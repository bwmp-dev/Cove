import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Boxes, LayoutDashboard } from "lucide-react";
import { useState } from "react";
import { errorMessage } from "../api/client";
import { useQueueOperation } from "../api/mutations";
import { projectsQuery, type Project } from "../api/projects";
import { healthAlertsQuery, inventoryQuery, nodesQuery, operationsQuery } from "../api/queries";
import type { Node, WorkloadSummary } from "../api/types";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { Checkbox } from "../components/Checkbox";
import { DeployDialog } from "../components/DeployReview";
import { OperationsTable } from "../components/OperationsTable";
import { ActivityFeed } from "../components/ActivityFeed";
import { SetupChecklist } from "../components/SetupChecklist";
import { RelativeTime } from "../components/RelativeTime";
import { HealthAlertList } from "../components/HealthAlerts";
import { ResourceIcon } from "../components/ResourceIcon";
import { Placement } from "../components/ResourceTable";
import { NodeStateLabel, StatusDot } from "../components/status";
import { Button, EmptyState, LoadingRows, PageHeader, QueryError, Section } from "../components/ui";
import { formatDuration } from "../lib/format";
import { countLabel } from "../lib/hierarchy";
import { useNow, useOnline } from "../lib/hooks";
import { actionLabels, isActive, resourceTypeLabel, stateLabels } from "../lib/operations";
import { can, currentTeam, managesTeam } from "../lib/permissions";
import { useSession } from "../lib/session";
import { healthStatuses, resourceHealth, type HealthStatus } from "../lib/resource-health";
import { buttonClass, choiceClass, linkClass, listLinkClass, tableHeadClass, tableRowClass } from "../lib/styles";

const attention = new Set<HealthStatus>(["failed", "interrupted"]);
const resourceLimit = 8;
const kinds = ["service", "database", "job"] as const;

function counts(resources: WorkloadSummary[]) {
  const values = new Map<HealthStatus, number>();
  for (const resource of resources) {
    const status = resourceHealth(resource);
    values.set(status, (values.get(status) ?? 0) + 1);
  }
  return values;
}

function Breakdown({ resources, selected }: { resources: WorkloadSummary[]; selected: ReadonlySet<HealthStatus> }) {
  const rows = kinds.map((kind) => {
    const items = resources.filter((resource) => (resource.kind || "service") === kind);
    return { kind, label: resourceTypeLabel(kind) + "s", items };
  });
  return (
    <Section title="By kind" flush>
      <div className="overflow-x-auto">
        <table className="w-full text-right text-[13px] tabular-nums">
          <caption className="sr-only">Resources by kind and status</caption>
          <thead>
            <tr className={tableHeadClass}>
              <th scope="col" className="p-3 text-left">
                Kind
              </th>
              <th scope="col" className="px-2">
                Total
              </th>
              {healthStatuses.map(({ id, label }) => (
                <th key={id} scope="col" className={`px-2 py-2 last:pr-4 ${selected.has(id) ? "bg-info-tint text-fg" : ""}`}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...rows, { kind: null, label: "All kinds", items: resources }].map(({ kind, label, items }) => {
              const totals = counts(items);
              return (
                <tr key={label} className={`${tableRowClass} ${kind ? "" : "font-semibold"}`}>
                  <th scope="row" className="px-3 text-left font-medium whitespace-nowrap">
                    <span className="flex items-center gap-2">
                      <ResourceIcon kind={kind ?? "service"} className="size-4 text-fg-muted" />
                      {label}
                    </span>
                  </th>
                  <td className="px-2 font-semibold">{items.length}</td>
                  {healthStatuses.map(({ id }) => (
                    <td
                      key={id}
                      className={`px-2 last:pr-4 ${selected.has(id) ? "bg-info-tint" : ""} ${totals.get(id) && id === "failed" ? "text-bad" : totals.get(id) && id === "interrupted" ? "text-warn" : "text-fg-muted"}`}
                    >
                      {totals.get(id) ?? 0}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function ResourceStatus({ resource }: { resource: WorkloadSummary }) {
  const op = resource.last_operation;
  const health = resourceHealth(resource);
  const status = healthStatuses.find((s) => s.id === health);
  const action = op && resource.kind === "job" && op.action === "deploy" ? "Run" : op && actionLabels[op.action];
  return (
    <div className="flex items-center gap-2">
      <StatusDot tone={status?.tone ?? "neutral"} />
      {op && (attention.has(health) || health === "active") ? (
        <Link className="rounded hover:underline" to="/operations/$operationId" params={{ operationId: op.id }}>
          {health === "active" ? action : `Last ${action?.toLowerCase()}`} {op.state}
        </Link>
      ) : (
        status?.label
      )}
    </div>
  );
}

function ResourceDetails({ resource, expanded, onToggle }: { resource: WorkloadSummary; expanded: boolean; onToggle: () => void }) {
  return (
    <>
      <button type="button" aria-expanded={expanded} onClick={onToggle} className="ml-auto min-h-10 text-fg @xl:hidden">
        {expanded ? "Hide details" : "Details"}
        <span className="sr-only"> for {resource.name}</span>
      </button>
      {expanded && (
        <div className="w-full space-y-1 wrap-anywhere @xl:hidden">
          <p>
            {resource.kind || "service"} on {resource.node}
          </p>
          <Link to="/resources/$resourceId" params={{ resourceId: resource.id }} className={linkClass}>
            Open resource<span className="sr-only"> {resource.name}</span>
          </Link>
        </div>
      )}
    </>
  );
}

function ResourceRow({ resource, projects }: { resource: WorkloadSummary; projects: Project[] }) {
  const op = resource.last_operation;
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const queue = useQueueOperation(resource.id);
  const online = useOnline();
  const redeploy = op?.action === "deploy" && attention.has(resourceHealth(resource)) && !resource.preview && can(resource.permissions, "operate");
  const label = resource.kind === "job" ? "Deploy and run" : "Redeploy";
  return (
    <li className="group px-4 py-3 text-[13px] hover:bg-raised">
      <div className="grid items-center gap-x-3 gap-y-1 @xl:grid-cols-[1fr_1.25fr_1.15fr_9rem]">
        <Link to="/resources/$resourceId" params={{ resourceId: resource.id }} className={`${listLinkClass} flex min-w-0 items-center gap-2`}>
          <ResourceIcon kind={resource.kind} className="size-4 shrink-0 text-fg-muted" />
          <span className="wrap-anywhere">{resource.name}</span>
        </Link>
        <div className="min-w-0 text-xs wrap-anywhere text-fg-muted">
          <Placement resource={resource} projects={projects} />
        </div>
        <ResourceStatus resource={resource} />
        <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted @xl:justify-end">
          {op && <RelativeTime value={op.created_at} className="@xl:pointer-coarse:hidden @xl:group-hover:hidden @xl:group-focus-within:hidden" />}
          <ResourceDetails resource={resource} expanded={expanded} onToggle={() => setExpanded(!expanded)} />
          {op && (
            <div
              className={`${expanded ? "flex" : "hidden"} flex-wrap items-center gap-2 @xl:hidden @xl:group-hover:flex @xl:group-focus-within:flex @xl:pointer-coarse:flex`}
            >
              {redeploy && (
                <Button size="sm" aria-label={`${label} ${resource.name}`} disabled={!online || queue.isPending} onClick={() => setOpen(true)}>
                  {label}
                </Button>
              )}
              <Link to="/operations/$operationId" params={{ operationId: op.id }} className={linkClass}>
                View logs<span className="sr-only"> for {resource.name}</span>
              </Link>
            </div>
          )}
        </div>
      </div>
      {open && redeploy && (
        <DeployDialog
          open
          title={label+" "+resource.name+"?"} confirmLabel={label} workloadId={resource.id}
          pending={queue.isPending}
          onCancel={() => setOpen(false)}
          onDeploy={(reason) => queue.mutate({ action: "deploy", reason }, { onSettled: () => setOpen(false) })}
        >
          Review changes before deploying {resource.name}.
        </DeployDialog>
      )}
      {queue.isError && (
        <p role="alert" className="mt-2 text-bad">
          {errorMessage(queue.error)}
        </p>
      )}
    </li>
  );
}

function Nodes({ nodes, resources }: { nodes: Node[]; resources: WorkloadSummary[] }) {
  const ready = nodes.filter((node) => node.state === "ready");
  const totals = new Map<string, number>();
  for (const resource of resources) totals.set(resource.node_id, (totals.get(resource.node_id) ?? 0) + 1);
  return (
    <Section
      title="Nodes"
      description={`${ready.length} of ${nodes.length} ready · Resources per node`}
      flush
      actions={
        <Link to="/nodes" className={linkClass}>
          View all
        </Link>
      }
    >
      {nodes.length === 0 ? (
        <EmptyState title="No nodes yet">No nodes are available to this team.</EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-px bg-line text-[13px] @xs:grid-cols-2">
          {[...nodes.filter((node) => node.state !== "ready"), ...ready].map((node) => (
            <li key={node.id} className={node.state === "ready" ? "min-w-0" : "col-span-full min-w-0"}>
              <Link
                to="/nodes/$nodeId"
                params={{ nodeId: node.id }}
                className={`flex h-full flex-wrap items-center gap-2 px-3 py-1.5 hover:bg-raised pointer-coarse:min-h-11 ${node.state === "ready" ? "bg-surface" : node.state === "unreachable" ? "bg-bad-tint" : "bg-warn-tint"}`}
              >
                <span className="wrap-anywhere">{node.name}</span>
                <NodeStateLabel state={node.state} />
                <span className="ml-auto text-xs text-fg-muted tabular-nums">{totals.get(node.id) ?? 0}<span className="sr-only"> resources</span></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function ActiveOperations({ resources }: { resources: WorkloadSummary[] }) {
  const now = useNow(1000);
  const active = resources
    .flatMap((resource) => {
      const op = resource.last_operation;
      return op && isActive(op.state) ? [{ resource, op }] : [];
    })
    .sort((a, b) => Date.parse(a.op.created_at) - Date.parse(b.op.created_at));
  const running = active.filter(({ op }) => op.state === "running").length;
  return (
    <Section
      title="Active operations"
      description={`${running} running · ${active.length - running} queued`}
      flush
      actions={
        <Link to="/operations" search={{ state: "active" }} className={linkClass}>
          View all
        </Link>
      }
    >
      {active.length ? (
        <ul className="divide-y divide-line">
          {active.slice(0, 10).map(({ resource, op }) => (
            <li key={op.id}>
              <Link
                to="/operations/$operationId"
                params={{ operationId: op.id }}
                className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-raised pointer-coarse:min-h-11"
              >
                <span className="sr-only">{stateLabels[op.state]}</span>
                <StatusDot tone={op.state === "running" ? "info" : "neutral"} />
                <span>{actionLabels[op.action]}</span>
                <span className="min-w-0 flex-1 truncate text-fg-muted" title={resource.name}>
                  {resource.name}
                </span>
                <span className="text-xs text-fg-muted tabular-nums">
                  {op.state === "queued" ? (
                    "Waiting"
                  ) : (
                    <span title="Time since queued">{formatDuration(Math.max(0, now - Date.parse(op.created_at)))}</span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No active operations">Nothing is running or queued.</EmptyState>
      )}
    </Section>
  );
}

const alertLimit = 5;

// Alerts come from container, node and backup checks, so they can be active while every operation succeeded.
function HealthAlerts() {
  const session = useSession();
  const alerts = useQuery({ ...healthAlertsQuery, enabled: managesTeam(currentTeam(session)) || Boolean(session?.is_admin) });
  if (alerts.isError) {
    return (
      <Section title="Health alerts">
        <QueryError what="health alerts" error={alerts.error} onRetry={() => void alerts.refetch()} retrying={alerts.isFetching} />
      </Section>
    );
  }
  const active = alerts.data?.filter((alert) => alert.active) ?? [];
  if (!active.length) return null;
  return (
    <Section
      title="Health alerts"
      description={active.length > alertLimit ? `Showing ${alertLimit} of ${active.length} active alerts` : `${active.length} active`}
      actions={
        <Link to="/notifications" hash="health-alerts" className={linkClass}>
          View all
        </Link>
      }
      flush
    >
      <HealthAlertList alerts={active.slice(0, alertLimit)} />
    </Section>
  );
}

type DashboardView = "resources" | "nodes" | "activity";

interface OverviewProps {
  projects: Project[];
  resources: WorkloadSummary[];
  nodes: Node[];
  view: DashboardView;
  setView: (view: DashboardView) => void;
}

function Overview({ projects, resources, nodes, view, setView }: OverviewProps) {
  const [selected, setSelected] = useState(attention);
  const totals = counts(resources);
  const matching = resources
    .filter((r) => !selected.size || selected.has(resourceHealth(r)))
    .sort(
      (a, b) => (b.last_operation ? Date.parse(b.last_operation.created_at) : 0) - (a.last_operation ? Date.parse(a.last_operation.created_at) : 0),
    );
  const problems = selected.size > 0 && [...selected].every((s) => attention.has(s));
  return (
    <>
      <Section
        title="Resources by status"
        description={`${countLabel(resources.length, "resource")} across ${countLabel(projects.length, "project")}. Select statuses to filter the list below.`}
        actions={
          <div className="flex items-center gap-3 text-xs text-fg-muted">
            <span>
              {selected.size} of {healthStatuses.length} selected
            </span>
            <Button variant="ghost" size="sm" disabled={!selected.size} onClick={() => setSelected(new Set())}>
              Clear selection
            </Button>
          </div>
        }
      >
        {resources.length === 0 ? (
          <EmptyState title="No resources yet">Resources will appear here after you create them.</EmptyState>
        ) : (
          <>
            <div aria-hidden className="mb-3 flex h-2 gap-px overflow-hidden rounded-full">
              {healthStatuses.map(({ id, bar }) => totals.has(id) && <span key={id} className={bar} style={{ flex: totals.get(id) }} />)}
            </div>
            <fieldset className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 xl:grid-cols-6">
              <legend className="sr-only">Filter resources by status</legend>
              {healthStatuses.map(({ id, label, tone }) => {
                const total = totals.get(id) ?? 0;
                return (
                  <label key={id} className={`${choiceClass} flex-col items-stretch! gap-1!`}>
                    <span className="flex items-center gap-2">
                      <Checkbox
                        className="size-4"
                        aria-label={label}
                        checked={selected.has(id)}
                        onChange={() => {
                          const next = new Set(selected);
                          if (next.has(id)) next.delete(id);
                          else next.add(id);
                          setSelected(next);
                        }}
                      />
                      {label}
                    </span>
                    <span className="flex items-center gap-2">
                      <StatusDot tone={tone} />
                      <span className="text-sm font-semibold text-fg tabular-nums xl:text-lg">{total}</span>
                      <span className="text-xs tabular-nums">{((100 * total) / resources.length).toFixed(1)}%</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          </>
        )}
      </Section>
      <div className="px-4 sm:px-6 xl:hidden">
        <ViewSwitcher
          label="Dashboard view"
          value={view}
          onChange={setView}
          options={[
            { value: "resources", label: "Resources" },
            { value: "nodes", label: "Nodes" },
            { value: "activity", label: "Activity" },
          ]}
        />
      </div>
      <div className="grid items-start gap-x-5 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] xl:px-6 xl:[&_section]:px-0">
        <div className={`min-w-0 @container ${view === "resources" ? "" : "hidden xl:block"}`}>
          <div className="hidden xl:block">
            <Breakdown resources={resources} selected={selected} />
          </div>
          <Section
            title={problems ? "Resources needing attention" : "Resources"}
            flush
            description={
              <span aria-live="polite">
                {matching.length > resourceLimit
                  ? `Showing ${resourceLimit} of ${matching.length} resources`
                  : `${countLabel(matching.length, "resource")} matched`}
              </span>
            }
            actions={
              <Link to="/resources" search={selected.size ? { health: [...selected].join(",") } : {}} className={linkClass}>
                Open in All resources
              </Link>
            }
          >
            {matching.length ? (
              <>
                <div
                  aria-hidden
                  className="hidden grid-cols-[1fr_1.25fr_1.15fr_9rem] gap-x-3 border-b border-line px-4 py-2 text-xs text-fg-muted @xl:grid"
                >
                  <span>Resource</span>
                  <span>Project and environment</span>
                  <span>Status</span>
                  <span className="text-right">When</span>
                </div>
                <ul className="divide-y divide-line">
                  {matching.slice(0, resourceLimit).map((resource) => (
                    <ResourceRow key={resource.id} resource={resource} projects={projects} />
                  ))}
                </ul>
              </>
            ) : (
              <EmptyState title={problems ? "No failed or interrupted operations" : "No matching resources"}>No resources match the selected statuses.</EmptyState>
            )}
          </Section>
        </div>
        <div className="min-w-0 @container">
          <div className={view === "nodes" ? "" : "hidden xl:block"}>
            <Nodes nodes={nodes} resources={resources} />
          </div>
          <div className={view === "activity" ? "" : "hidden xl:block"}>
            <ActiveOperations resources={resources} />
          </div>
        </div>
      </div>
    </>
  );
}

export function DashboardPage() {
  const projects = useQuery(projectsQuery);
  const resources = useQuery(inventoryQuery);
  const operations = useQuery(operationsQuery);
  const nodes = useQuery(nodesQuery);
  const [view, setView] = useState<DashboardView>("resources");
  const failed = [projects, resources, nodes].find((query) => query.isError);
  return (
    <>
      <PageHeader
        icon={<LayoutDashboard aria-hidden />}
        title="Dashboard"
        description="Projects, infrastructure, and recent activity for your current team."
        actions={
          <Link to="/resources" className={buttonClass()}>
            <Boxes aria-hidden className="size-3.5" />
            All resources
          </Link>
        }
      />
      <SetupChecklist />
      <HealthAlerts />
      {failed ? (
        <Section title="Overview">
          <QueryError what="dashboard data" error={failed.error} onRetry={() => void failed.refetch()} retrying={failed.isFetching} />
        </Section>
      ) : projects.data && resources.data && nodes.data ? (
        <Overview projects={projects.data} resources={resources.data} nodes={nodes.data} view={view} setView={setView} />
      ) : (
        <LoadingRows label="Loading dashboard" />
      )}
      {/* Narrow screens show these under the Activity view; when the overview failed there is no switcher to reach them. */}
      <div className={view === "activity" || failed ? "" : "hidden xl:block"}>
        <Section title="Recent operations" actions={<Link to="/operations" className={linkClass}>View all</Link>} flush>
          {operations.isError ? (
            <QueryError what="recent operations" error={operations.error} onRetry={() => void operations.refetch()} retrying={operations.isFetching} />
          ) : operations.isPending ? (
            <LoadingRows label="Loading operations" />
          ) : operations.data.length ? (
            <OperationsTable operations={operations.data.slice(0, 10)} history={operations.data} resources={resources.data ?? []} caption="Recent operations" />
          ) : (
            <EmptyState title="No operations yet">Deployment and other resource operations will appear here.</EmptyState>
          )}
        </Section>
        <ActivityFeed />
      </div>
    </>
  );
}
