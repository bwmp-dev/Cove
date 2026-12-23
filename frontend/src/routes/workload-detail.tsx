import { ResourceMove } from "../components/ResourceMove";
import { Clone } from "../components/Clone";
import { SaveAsTemplate } from "../components/SaveAsTemplate";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, Outlet, useRouterState } from "@tanstack/react-router";
import {
  Archive,
  Boxes,
  ChevronDown,
  ClipboardCheck,
  Container,
  Database,
  HardDrive,
  FileClock,
  FileCode,
  FolderOpen,
  Gauge,
  GitPullRequest,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  ChartLine,
  Network,
  Play,
  RotateCcw,
  Rocket,
  ScrollText,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Stethoscope,
  Timer,
  Webhook,
  type LucideIcon,
} from "lucide-react";
import { createContext, use, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { errorMessage, isStatus } from "../api/client";
import { useCancelOperation, useQueueOperation } from "../api/mutations";
import { projectsQuery, type Project } from "../api/projects";
import { nodesQuery, operationQuery, workloadOperationsQuery, workloadQuery } from "../api/queries";
import { ResourceExec } from "../components/ResourceExec";
import type { Operation, Route, WorkerOperation, Workload } from "../api/types";
import { Backups } from "../components/Backups";
import { PostgresPITR } from "../components/PostgresPITR";
import { useCapacityGate } from "../components/CapacityCheck";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DeployDialog } from "../components/DeployReview";

import { connectionGraphQuery } from "../api/private-connections";
import { connectionStates, endpointLabel } from "../lib/connections";
import { jobScheduleQuery, workloadRuntimeQuery } from "../api/queries";
import { Dialog } from "../components/ConfirmDialog";
import { DeleteResource } from "../components/DeleteResource";
import { LiveLogs } from "../components/LiveLogs";
import { LogHistory } from "../components/LogHistory";
import { EnvironmentHoldNotice, useEnvironmentHold } from "../components/EnvironmentSuspension";
import { IdleHoldNotice, useIdleState } from "../components/IdleSleep";
import { ScaleOutcome } from "../components/CpuAutoscale";
import { JobOutcome } from "../components/JobOutcome";
import { LogViewer } from "../components/LogViewer";
import { OperationResultNotice } from "../components/OperationResultNotice";
import { WorkloadMetricHistory } from "../components/MetricHistory";
import { OperationsTable } from "../components/OperationsTable";
import { Notes } from "../components/Notes";
import { RelativeTime } from "../components/RelativeTime";
import { RouteTraffic } from "../components/RouteTraffic";
import { RuntimeContainers } from "../components/Runtime";
import { PendingRolloutMessage, StagedRollout, usePendingRollout } from "../components/StagedRollout";
import { NodeStateLabel, OperationStateLabel } from "../components/status";
import { PinButton } from "../components/PinButton";
import { OperationHistory } from "../components/OperationsTable";
import { useMediaQuery } from "../components/useMediaQuery";
import { Select } from "../components/Select";
import { formatAbsolute, formatAbsoluteInZone } from "../lib/format";
import { useDisplayTimeZone } from "../lib/timezone";
import { ContainerLogs } from "../components/Runtime";
import { StatusLabel } from "../components/status";
import { Breadcrumbs, Button, DefinitionList, EmptyState, LoadingRows, MetaList, Notice, PageHeader, QueryError, Section } from "../components/ui";
import { countLabel, findPlacement } from "../lib/hierarchy";
import { useOnline } from "../lib/hooks";
import { backupRights, can, currentTeam, managesTeam, pitrRights } from "../lib/permissions";
import { pitrApplies } from "../lib/pitr";
import { useSession } from "../lib/session";
import { actionLabels, activeOperation, allowedActions, isActive, isSuspensionAction, latestDeploymentOperation, noOutputMessage, resourceTypeLabel, stateLabels, workerResult, workloadKind } from "../lib/operations";
import { holdBlocks, holdReason, type EnvironmentHold } from "../lib/suspension";
import { idleBlocks, idleReason, type IdleHold } from "../lib/idle";
import { resultSummary } from "../lib/rollouts";
import { ResourceIcon } from "../components/ResourceIcon";
import { engineName } from "../lib/databases";
import { isLinkableRoute, isTransportRoute, transportSummary } from "../lib/route-transports";
import { buttonClass, groupLabelClass, navItemClass, linkClass } from "../lib/styles";
import { tabLinkClass } from "../lib/styles";

const route = getRouteApi("/app/resources/$resourceId");

const ResourceContext = createContext<Workload | null>(null);

export function useResource() {
  const workload = use(ResourceContext);
  if (!workload) throw new Error("Resource pages must render inside the resource layout.");
  return workload;
}

const actionIcons = { deploy: Rocket, start: Play, stop: Square, restart: RotateCcw } as const;

function outcome(operation: Operation, kind: "service" | "job") {
  // Workers with job results report the exit status themselves; it is shown with JobOutcome.
  if (kind === "job" && operation.action === "deploy" && !workerResult(operation)?.job) {
    if (operation.state === "succeeded") return "The last run completed with exit code 0.";
    if (operation.state === "failed") return "The last run failed. Check the logs for the job's exit status.";
  }
  if (operation.state === "interrupted") {
    return "The worker stopped tracking this operation before it finished. Check the logs, then run the action again if needed.";
  }
  return null;
}

function LatestOperation({ operation, kind }: { operation: Operation; kind: "service" | "job" }) {
  const message = outcome(operation, kind);
  const worker = workerResult(operation);
  const revision = worker?.revision;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
        <Link to="/operations/$operationId" params={{ operationId: operation.id }} className={linkClass}>
          {kind === "job" && operation.action === "deploy" ? "Run" : actionLabels[operation.action]}
        </Link>
        <OperationStateLabel state={operation.state} />
        <RelativeTime value={operation.created_at} className="text-fg-muted" />
        {revision && (
          <span className="font-mono text-xs text-fg-muted" title={revision}>
            {revision.slice(0, 7)}
          </span>
        )}
      </div>
      {message && <p className="text-[13px] text-fg-muted">{message}</p>}
      {worker?.job && <JobOutcome job={worker.job} />}
      {worker?.rollout && <RolloutResult rollout={worker.rollout} />}
      {worker?.scale && (
        <div className="text-[13px]">
          <ScaleOutcome scale={worker.scale} />
        </div>
      )}
      <OperationResultNotice operation={operation} />
      <LogViewer key={operation.id} operationId={operation.id} active={isActive(operation.state)} />
    </div>
  );
}

function RolloutResult({ rollout }: { rollout: NonNullable<WorkerOperation["rollout"]> }) {
  return (
    <div className="space-y-1">
      <p className="text-[13px] text-fg-muted">{resultSummary(rollout)}</p>
      {rollout.reason && <p className="text-xs break-words text-fg-muted">{rollout.reason}</p>}
    </div>
  );
}

function PlacementLink({ workload, projects }: { workload: Workload; projects: Project[] | undefined }) {
  const placement = findPlacement(projects, workload.environment_id, workload.project_id);
  if (placement && !placement.environment) return <Link to="/projects/$projectId" params={{ projectId: placement.project.id }} className={linkClass}>{placement.project.name} / <span className="whitespace-nowrap">Project resources</span></Link>;
  if (placement?.environment) {
    return (
      <Link
        to="/projects/$projectId/environments/$environmentId"
        params={{ projectId: placement.project.id, environmentId: placement.environment.id }}
        className={linkClass}
      >
        {placement.project.name} / <span className="whitespace-nowrap">{placement.environment.name}</span>
      </Link>
    );
  }
  return (
    <span>
      <span className="text-fg-muted">Project unavailable</span>{" "}
      {can(workload.permissions, "edit") && (
        <Link to="/resources/$resourceId/settings" params={{ resourceId: workload.id }} className="rounded text-fg underline underline-offset-4">
          Assign
        </Link>
      )}
    </span>
  );
}

// Explains why the resource actions are disabled and offers the way out, next to the actions themselves.
function ActiveOperationStatus({ id, operation, kind, database }: { id: string; operation: Operation; kind: "service" | "job"; database: boolean }) {
  const cancel = useCancelOperation(operation.id);
  // Only the detail endpoint reports can_cancel; database maintenance refuses cancellation once queued.
  const detail = useQuery({ ...operationQuery(operation.id), enabled: database });
  const cancellable = !database || (detail.data !== undefined && detail.data.can_cancel !== false);
  const online = useOnline();
  const [confirm, setConfirm] = useState(false);
  const label = kind === "job" && operation.action === "deploy" ? "Run" : actionLabels[operation.action];
  const requested = operation.cancel_requested || cancel.isSuccess;
  // Pause and resume operations belong to the environment; they are changed from its page, not cancelled here.
  const environmentOwned = isSuspensionAction(operation.action);
  return (
    <div id={id} className="flex max-w-md flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted md:justify-end md:text-right">
      <span>
        {label} {stateLabels[operation.state].toLowerCase()}. Other actions are available when it finishes.
      </span>
      <span className="inline-flex shrink-0 items-center gap-3 whitespace-nowrap">
        <Link to="/operations/$operationId" params={{ operationId: operation.id }} className={linkClass}>
          View operation
        </Link>
        {!environmentOwned && cancellable && <button
          type="button"
          className={`${linkClass} disabled:cursor-not-allowed disabled:text-fg-disabled disabled:no-underline`}
          disabled={!online || cancel.isPending || requested}
          onClick={() => setConfirm(true)}
        >
          {requested ? "Cancellation requested" : "Cancel operation"}
        </button>}
      </span>
      {database && detail.data?.can_cancel === false && <span>Database maintenance cannot be cancelled after it is queued.</span>}
      {cancel.isError && <span role="alert" className="text-bad">Could not request cancellation: {errorMessage(cancel.error)}</span>}
      <ConfirmDialog open={confirm} title="Cancel this operation?" confirmLabel="Cancel operation" danger onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); cancel.mutate(); }}>
        This stops the deployment command when the worker acknowledges it. Changes already made to containers are not undone; check the resource afterward.
      </ConfirmDialog>
    </div>
  );
}

function useResourceActions(workload: Workload, hold: EnvironmentHold, holdId: string, idle: IdleHold, idleId: string) {
  const operations = useQuery(workloadOperationsQuery(workload.id));
  const queue = useQueueOperation(workload.id);
  const online = useOnline();
  const [confirmStop, setConfirmStop] = useState(false);
  const [confirmDeploy, setConfirmDeploy] = useState(false);
  const kind = workloadKind(workload.kind);
  const active = operations.data ? activeOperation(operations.data, workload.id) : undefined;
  const pendingRollout = usePendingRollout(workload, Boolean(active));
  // The capacity check runs first; a passed or skipped check opens the deployment review, which still asks for a reason.
  const capacity = useCapacityGate({ workloadId: workload.id, actionLabel: kind === "job" ? "Deploy and run" : "Deploy", onDeploy: () => setConfirmDeploy(true) });
  const blocked = !online || Boolean(active) || queue.isPending || operations.isPending || capacity.checking;
  const statusId = useId();
  const rolloutId = useId();
  const deployLabel = kind === "job" ? "Deploy and run" : actionLabels.deploy;
  const queuedAction = queue.variables?.action;

  return {
    buttons: (
      <div className="flex flex-col gap-2 md:items-end">
        <div className="flex flex-wrap items-center gap-2">
          {allowedActions(kind).filter(action => !workload.preview_source_id || action === "stop").map((action) => {
            const Icon = actionIcons[action];
            const pending = (queue.isPending && queuedAction === action) || (action === "deploy" && capacity.checking);
            const label = action === "deploy" ? deployLabel : actionLabels[action];
            const waitsForRollout = action === "deploy" && Boolean(pendingRollout);
            const held = action !== "stop" && holdBlocks(hold, action);
            const asleep = action !== "stop" && idleBlocks(idle, action);
            return (
              <Button
                key={action}
                variant={action === "deploy" ? "primary" : "secondary"}
                disabled={blocked || waitsForRollout || held || asleep}
                aria-describedby={active ? statusId : held && hold.kind !== "loading" ? holdId : asleep && idle.kind !== "loading" ? idleId : waitsForRollout ? rolloutId : undefined}
                pending={pending}
                onClick={() => (action === "stop" ? setConfirmStop(true) : action === "deploy" ? capacity.start() : queue.mutate({ action }))}
              >
                {!pending && <Icon aria-hidden className="size-3.5" />}
                {label}
              </Button>
            );
          })}
        </div>
        {active && <ActiveOperationStatus id={statusId} operation={active} kind={kind} database={workload.kind === "database"} />}
        {!active && pendingRollout && <PendingRolloutMessage id={rolloutId} workloadId={workload.id} action="deploy again" className="max-w-md md:text-right" />}
      </div>
    ),
    feedback: (
      <>
        {capacity.dialog}
        <DeployDialog
          open={confirmDeploy}
          title={`${deployLabel} ${workload.name}?`}
          confirmLabel={deployLabel}
          workloadId={workload.id}
          pending={queue.isPending}
          onCancel={() => setConfirmDeploy(false)}
          onDeploy={(reason) => queue.mutate({ action: "deploy", reason }, { onSettled: () => setConfirmDeploy(false) })}
        >
          Cove queues the deployment with the saved configuration. Deployment policies, approvals and windows still apply.
        </DeployDialog>
        <ConfirmDialog
          open={confirmStop}
          title={`Stop ${workload.name}?`}
          confirmLabel="Stop"
          danger
          onCancel={() => setConfirmStop(false)}
          onConfirm={() => {
            setConfirmStop(false);
            queue.mutate({ action: "stop" });
          }}
        >
          {kind === "job"
            ? "The job's containers on the node will be stopped. Deploy runs the job again."
            : "The resource's containers on the node will be stopped and stay down until you start or deploy it again."}
        </ConfirmDialog>
        {queue.isSuccess && queuedAction && (
          <Notice
            tone="success"
            title={`${actionLabels[queuedAction]} queued`}
            action={
              <Link to="/operations/$operationId" params={{ operationId: queue.data.id }} className={buttonClass("ghost")}>
                View operation
              </Link>
            }
          />
        )}
        {queue.isError && queuedAction && (
          <Notice tone={isStatus(queue.error, 409) ? "warn" : "error"} title={`Could not queue ${actionLabels[queuedAction].toLowerCase()}`}>
            {isStatus(queue.error, 409) ? "Another operation is already active for this resource. Wait for it to finish." : errorMessage(queue.error)}
          </Notice>
        )}
      </>
    ),
  };
}

// Links the first public exact hostname. Wildcard patterns and private (LAN or Tailscale) hostnames show as text, and
// a resource with only TCP and UDP routes names its first listener instead, because raw routes have no URL.
function HeaderRoute({ routes }: { routes: Route[] }) {
  const http = routes.filter((route) => !isTransportRoute(route));
  const first = http.find(isLinkableRoute) ?? http[0] ?? routes[0];
  if (!first) return null;
  const more = routes.length > 1 && <span className="text-fg-subtle"> +{routes.length - 1}</span>;
  let label;
  if (isTransportRoute(first)) label = <span className="break-words">{transportSummary(first)}</span>;
  else if (!isLinkableRoute(first)) label = <span className="font-mono text-xs break-all">{first.domain}</span>;
  else {
    label = (
      <a href={`https://${first.domain}`} target="_blank" rel="noreferrer" className="rounded break-all hover:text-fg">
        {first.domain}
      </a>
    );
  }
  return (
    <span>
      {label}
      {more}
    </span>
  );
}

function ResourceHeader({ workload }: { workload: Workload }) {
  const operations = useQuery(workloadOperationsQuery(workload.id));
  const nodes = useQuery(nodesQuery);
  const projects = useQuery(projectsQuery);
  const { hold, state: holdState } = useEnvironmentHold(workload);
  const holdId = useId();
  const idle = useIdleState(workload);
  const idleId = useId();
  const actions = useResourceActions(workload, hold, holdId, idle.hold, idleId);
  const kind = workloadKind(workload.kind);
  const node = nodes.data?.find((item) => item.id === workload.node_id);
  const placement = findPlacement(projects.data, workload.environment_id, workload.project_id);
  const latest = operations.data ? latestDeploymentOperation(operations.data, workload.id) : undefined;
  const section = useCurrentSection(resourceSections(workload, true), workload.id);
  const admin = useSession()?.is_admin ?? false;

  return (
    <>
      <PageHeader
        breadcrumbs={
          <Breadcrumbs>
            {placement ? (
              <Link key="projects" to="/projects" className="rounded hover:text-fg">
                Projects
              </Link>
            ) : (
              <Link key="resources" to="/resources" className="rounded hover:text-fg">
                All resources
              </Link>
            )}
            {placement && (
              <Link key="project" to="/projects/$projectId" params={{ projectId: placement.project.id }} className="rounded hover:text-fg">
                {placement.project.name}
              </Link>
            )}
            {placement?.environment && (
              <Link
                key="environment"
                to="/projects/$projectId/environments/$environmentId"
                params={{ projectId: placement.project.id, environmentId: placement.environment.id }}
                className="rounded hover:text-fg"
              >
                {placement.environment.name}
              </Link>
            )}
            {workload.name}
          </Breadcrumbs>
        }
        icon={<ResourceIcon kind={workload.kind} className="size-4" />}
        title={workload.name}
        documentTitle={section ? `${section.label} · ${workload.name}` : workload.name}
        description={
          <MetaList>
            <span key="kind">{workload.database ? `${resourceTypeLabel(workload.kind)} · ${engineName(workload.database.engine)} ${workload.database.version}` : resourceTypeLabel(workload.kind)}</span>
            <span key="node" className="inline-flex min-w-0 items-center gap-2 align-middle">
              <Link to="/nodes/$nodeId" params={{ nodeId: workload.node_id }} className="truncate rounded hover:text-fg">
                {node?.name ?? "Node"}
              </Link>
              {node && <NodeStateLabel state={node.state} />}
            </span>
            {latest && (
              <span key="operation" className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 align-middle">
                <Link to="/operations/$operationId" params={{ operationId: latest.id }} className="rounded hover:text-fg">
                  {kind === "job" && latest.action === "deploy" ? "Run" : actionLabels[latest.action]}
                </Link>
                <OperationStateLabel state={latest.state} />
                <RelativeTime value={latest.created_at} className="text-fg-subtle" />
              </span>
            )}
            {workload.routes?.length ? <HeaderRoute key="domain" routes={workload.routes} /> : null}
            {workload.manually_stopped && (
              <span key="stopped" className="text-warn">
                Manually stopped, automatic deployments paused
              </span>
            )}
          </MetaList>
        }
        actions={
          <>
            {can(workload.permissions, "operate") && actions.buttons}
            <PinButton kind="workload" id={workload.id} name={workload.name} />
          </>
        }
      />
      <div className="space-y-2 px-4 pt-4 empty:hidden sm:px-6" aria-live="polite">
        {actions.feedback}
        {workload.pending_adoption_id && (
          <Notice
            tone="warn"
            title="Node adoption pending"
            action={
              admin ? (
                <Link to="/nodes/$nodeId" params={{ nodeId: workload.node_id }} hash={`adoption-${workload.pending_adoption_id}`} className={buttonClass("secondary")}>
                  Open adoption
                </Link>
              ) : undefined
            }
          >
            This resource was reserved by an adoption that has not finished. Its running containers were not restarted, and it stays read-only until the adoption completes.
            {admin ? " Resume or refresh the adoption on the node page." : " Ask an instance administrator to finish the adoption on the node page."}
          </Notice>
        )}
        <EnvironmentHoldNotice
          id={holdId}
          hold={hold}
          onRetry={() => void holdState.refetch()}
          retrying={holdState.isFetching}
          environment={
            placement?.environment && (
              <Link to="/projects/$projectId/environments/$environmentId" params={{ projectId: placement.project.id, environmentId: placement.environment.id }} className={buttonClass("secondary")}>
                Open {placement.environment.name}
              </Link>
            )
          }
        />
        <IdleHoldNotice id={idleId} workload={workload} idle={idle} />
        {workload.preview_source_id && <Notice>This is a temporary preview. Its configuration is managed by <Link to="/resources/$resourceId/previews" params={{ resourceId: workload.preview_source_id }} className="underline">the source resource</Link>. Closing it deletes its preview data.</Notice>}
        {node && node.state !== "ready" && (
          <Notice
            tone="warn"
            title="The node is not ready"
            action={
              <Link to="/nodes/$nodeId" params={{ nodeId: node.id }} className={buttonClass("secondary")}>
                Open node
              </Link>
            }
          >
            Operations are queued but cannot reach the worker until the node is reachable again.
          </Notice>
        )}
      </div>
    </>
  );
}

export function WorkloadPage() {
  const { resourceId } = route.useParams();
  const workload = useQuery(workloadQuery(resourceId));

  if (workload.isPending) return <LoadingRows label="Loading resource" />;
  if (workload.isError && !workload.data) {
    if (isStatus(workload.error, 404)) {
      return (
        <>
          <PageHeader
            icon={<Boxes aria-hidden />}
            breadcrumbs={
              <Breadcrumbs>
                <Link to="/resources" className="rounded hover:text-fg">
                  All resources
                </Link>
                Not found
              </Breadcrumbs>
            }
            title="Resource not found"
          />
          <EmptyState title="This resource does not exist">It may have been removed, or the link is incorrect.</EmptyState>
        </>
      );
    }
    return (
      <div className="px-4 py-5 sm:px-6">
        <QueryError what="the resource" error={workload.error} onRetry={() => void workload.refetch()} retrying={workload.isFetching} />
      </div>
    );
  }
  return (
    <ResourceContext key={workload.data.id} value={workload.data}>
      <ResourceHeader workload={workload.data} />
      <div className="min-w-0">
        <ResourceNav workload={workload.data} />
        <div className="min-w-0 pb-2">
          <Outlet />
        </div>
      </div>
    </ResourceContext>
  );
}

type ResourcePath =
  | "/resources/$resourceId"
  | "/resources/$resourceId/logs"
  | "/resources/$resourceId/metrics"
  | "/resources/$resourceId/operations"
  | "/resources/$resourceId/limits"
  | "/resources/$resourceId/general"
  | "/resources/$resourceId/source"
  | "/resources/$resourceId/domains"
  | "/resources/$resourceId/environment"
  | "/resources/$resourceId/networking"
  | "/resources/$resourceId/registry"
  | "/resources/$resourceId/backups"
  | "/resources/$resourceId/files"
  | "/resources/$resourceId/preflight"
  | "/resources/$resourceId/schedule"
  | "/resources/$resourceId/hooks"
  | "/resources/$resourceId/deployment-safety"
  | "/resources/$resourceId/previews"
  | "/resources/$resourceId/promotion"
  | "/resources/$resourceId/troubleshooting"
  | "/resources/$resourceId/configuration-history"
  | "/resources/$resourceId/database"
  | "/resources/$resourceId/object-storage"
  | "/resources/$resourceId/settings";

interface ResourceSection {
  to: ResourcePath;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
}

// Grouped by what the visitor is doing: watching the resource, configuring what runs, controlling releases, or managing its data and lifecycle.
// File access needs Read secrets and Edit configuration on the resource, because it reads and changes application data
// that may hold secrets; the control plane enforces this too.
function resourceSections(workload: Workload, canEditFiles: boolean): { label: string; links: ResourceSection[] }[] {
  if (workload.kind === "database") return databaseSections();
  const service = workloadKind(workload.kind) === "service";
  return [
    {
      label: "Monitor",
      links: [
        { to: "/resources/$resourceId", label: "Overview", icon: LayoutDashboard, exact: true },
        { to: "/resources/$resourceId/metrics", label: "Metrics", icon: ChartLine },
        { to: "/resources/$resourceId/logs", label: "Logs", icon: ScrollText },
        { to: "/resources/$resourceId/operations", label: "Operations", icon: History },
        { to: "/resources/$resourceId/troubleshooting", label: "Troubleshooting", icon: Stethoscope },
      ],
    },
    {
      label: "Configure",
      links: [
        { to: "/resources/$resourceId/general", label: "General", icon: SlidersHorizontal },
        { to: "/resources/$resourceId/source", label: "Source", icon: FileCode },
        { to: "/resources/$resourceId/environment", label: "Environment variables", icon: KeyRound },
        ...(workload.preview_source_id ? [] : [{ to: "/resources/$resourceId/object-storage" as const, label: "Object storage", icon: HardDrive }]),
        ...(service ? [{ to: "/resources/$resourceId/domains" as const, label: "Domains", icon: Globe }] : []),
        { to: "/resources/$resourceId/networking", label: "Networking", icon: Network },
        { to: "/resources/$resourceId/registry", label: "Registry", icon: Container },
        { to: "/resources/$resourceId/limits", label: "Resource limits", icon: Gauge },
      ],
    },
    {
      label: "Deploy",
      links: [
        { to: "/resources/$resourceId/preflight", label: "Preflight", icon: ClipboardCheck },
        ...(service ? [{ to: "/resources/$resourceId/deployment-safety" as const, label: "Deployment safety", icon: ShieldCheck }] : []),
        ...(service ? [{ to: "/resources/$resourceId/hooks" as const, label: "Deployment hooks", icon: Webhook }] : [{ to: "/resources/$resourceId/schedule" as const, label: "Schedule", icon: Timer }]),
        ...(service && workload.source && !workload.preview_source_id ? [{ to: "/resources/$resourceId/previews" as const, label: "Previews", icon: GitPullRequest }] : []),
        ...(service ? [{ to: "/resources/$resourceId/promotion" as const, label: "Promote release", icon: Rocket }] : []),
        { to: "/resources/$resourceId/configuration-history", label: "Change history", icon: FileClock },
      ],
    },
    {
      label: "Manage",
      links: [
        ...(service ? [{ to: "/resources/$resourceId/backups" as const, label: "Backups", icon: Archive }] : []),
        ...(canEditFiles ? [{ to: "/resources/$resourceId/files" as const, label: "Files", icon: FolderOpen }] : []),
        { to: "/resources/$resourceId/settings", label: "Settings", icon: Settings },
      ],
    },
  ];
}

// Managed databases have generated configuration, no public routes and no hooks, so only the pages that apply are offered.
function databaseSections(): { label: string; links: ResourceSection[] }[] {
  return [
    {
      label: "Monitor",
      links: [
        { to: "/resources/$resourceId", label: "Overview", icon: LayoutDashboard, exact: true },
        { to: "/resources/$resourceId/metrics", label: "Metrics", icon: ChartLine },
        { to: "/resources/$resourceId/logs", label: "Logs", icon: ScrollText },
        { to: "/resources/$resourceId/operations", label: "Operations", icon: History },
        { to: "/resources/$resourceId/troubleshooting", label: "Troubleshooting", icon: Stethoscope },
      ],
    },
    {
      label: "Configure",
      links: [
        { to: "/resources/$resourceId/database", label: "Database", icon: Database },
        { to: "/resources/$resourceId/general", label: "General", icon: SlidersHorizontal },
        { to: "/resources/$resourceId/source", label: "Configuration", icon: FileCode },
        { to: "/resources/$resourceId/environment", label: "Environment variables", icon: KeyRound },
        { to: "/resources/$resourceId/networking", label: "Networking", icon: Network },
        { to: "/resources/$resourceId/limits", label: "Resource limits", icon: Gauge },
      ],
    },
    {
      label: "Deploy",
      links: [
        { to: "/resources/$resourceId/preflight", label: "Preflight", icon: ClipboardCheck },
        { to: "/resources/$resourceId/configuration-history", label: "Change history", icon: FileClock },
      ],
    },
    {
      label: "Manage",
      links: [
        { to: "/resources/$resourceId/backups", label: "Backups", icon: Archive },
        { to: "/resources/$resourceId/settings", label: "Settings", icon: Settings },
      ],
    },
  ];
}

function SectionLinks({ workload, links }: { workload: Workload; links: ResourceSection[] }) {
  return links.map(({ to, label, icon: Icon, exact }) => (
    <Link key={to} to={to} params={{ resourceId: workload.id }} activeOptions={{ exact: Boolean(exact) }} className={navItemClass}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="truncate">{label}</span>
    </Link>
  ));
}

function useCurrentSection(groups: { label: string; links: ResourceSection[] }[], workloadId: string) {
  const pathname = useRouterState({ select: (state) => state.location.pathname }).replace(/\/$/, "");
  return groups
    .flatMap((group) => group.links.map((link) => ({ group: group.label, ...link, path: link.to.replace("$resourceId", workloadId) })))
    .find((link) => (link.exact ? pathname === link.path : pathname === link.path || pathname.startsWith(`${link.path}/`)));
}

// Phones get a disclosure naming the current section instead of a long horizontal strip.
function MobileResourceNav({ workload, groups }: { workload: Workload; groups: { label: string; links: ResourceSection[] }[] }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  // The panel hides on navigation; keep focus on the disclosure rather than losing it with the chosen link.
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
  }, [pathname]);
  const current = useCurrentSection(groups, workload.id);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpenOn(null);
      trigger.current?.focus();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  const CurrentIcon = current?.icon;
  return (
    <nav aria-label="Resource sections" className="border-b border-line px-4 py-2.5 sm:px-6 lg:hidden">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpenOn(open ? null : pathname)}
        className="flex h-9 pointer-coarse:h-11 w-full items-center gap-2 rounded-md border border-line-strong bg-raised px-3 text-left text-[13px] text-fg hover:bg-hover"
      >
        {CurrentIcon && <CurrentIcon aria-hidden className="size-4 shrink-0 text-fg-muted" />}
        <span className="min-w-0 flex-1 truncate">
          {current && <span className="text-fg-muted">{current.group} · </span>}
          <span className="font-medium">{current?.label ?? "Sections"}</span>
        </span>
        <ChevronDown aria-hidden className={`size-4 shrink-0 text-fg-muted transition-transform ${open ? "rotate-180" : ""}`} />
        <span className="sr-only">, show all sections</span>
      </button>
      <div ref={panel} id={panelId} hidden={!open} className="mt-2 space-y-3 pb-1">
        {groups.map((group) => (
          <div key={group.label}>
            <p className={groupLabelClass}>{group.label}</p>
            <div className="grid grid-cols-1 gap-0.5 min-[360px]:grid-cols-2">
              <SectionLinks workload={workload} links={group.links} />
            </div>
          </div>
        ))}
      </div>
    </nav>
  );
}

function ResourceMenu({ workload, group }: { workload: Workload; group: { label: string; links: ResourceSection[] } }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = useRouterState({select: state=>state.location.pathname});
  const current = group.links.find(link => link.to.replace("$resourceId",workload.id) === path);
  useEffect(()=>{
    const close = (event: Event) => {
      if (ref.current && !ref.current.contains(event.target as Node)) ref.current.open=false;
    };
    function escape(event: KeyboardEvent) {
      if(event.key === "Escape" && ref.current?.open){
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("keydown",escape);
    document.addEventListener("pointerdown",close);
    document.addEventListener("focusin",close);
    return ()=>{
      document.removeEventListener("keydown",escape);
      document.removeEventListener("pointerdown",close);
      document.removeEventListener("focusin",close);
    };
  },[]);
  useEffect(() => {
    const menu = ref.current;
    if (!menu?.open) return;
    if (menu.contains(document.activeElement)) menu.querySelector("summary")?.focus();
    menu.open = false;
  }, [path]);
  return (
    <details ref={ref} className="relative">
      <summary className={tabLinkClass+" cursor-pointer list-none"} data-status={current?"active":"inactive"}>
        <span>{group.label === "Deploy" ? "Deployment" : group.label}</span>
        {current && (
          <span className="font-normal text-fg-muted">
            <span className="sr-only">, </span>
            {current.label}
          </span>
        )}
        <ChevronDown aria-hidden className="size-3.5"/>
      </summary>
      <div className="absolute top-full right-0 z-20 max-h-[65vh] w-60 overflow-y-auto rounded-md border border-line-strong bg-panel p-1 shadow-lg">
        <SectionLinks workload={workload} links={group.links}/>
      </div>
    </details>
  );
}

function ResourceNav({ workload }: { workload: Workload }) {
  const groups = resourceSections(workload, can(workload.permissions, "read_secrets") && can(workload.permissions, "edit_configuration"));
  const direct = (link: ResourceSection) => link.to.endsWith("/database") || link.to.endsWith("/schedule");
  const primary = groups.flatMap(g=>g.label==="Monitor" ? g.links : g.links.filter(direct));
  return (
    <>
      <MobileResourceNav workload={workload} groups={groups} />
      <nav aria-label="Resource sections" className="hidden flex-wrap items-center justify-between gap-x-2 border-b border-line px-4 lg:flex">
        <div className="flex flex-wrap">
          {primary.map(({to, label, icon: Icon, exact})=>(
            <Link key={to} to={to} params={{resourceId:workload.id}} activeOptions={{exact:Boolean(exact)}} className={tabLinkClass}>
              <Icon aria-hidden className="size-3.5" />{label}
            </Link>
          ))}
        </div>
        <div className="ml-auto flex">
          {groups.filter(g=>g.label!=="Monitor").map(group=>(
            <ResourceMenu key={group.label} workload={workload} group={{...group,links:group.links.filter(link=>!direct(link))}} />
          ))}
        </div>
      </nav>
    </>
  );
}

function RunSummary({ workload, runs }: { workload: Workload; runs: Operation[] }) {
  const schedule = useQuery(jobScheduleQuery(workload.id));
  const timeZone = useDisplayTimeZone();
  const success = runs.find(run => run.state === "succeeded");
  function nextRun() {
    if (schedule.data?.ownership_required) return "Owner required";
    if (workload.manually_stopped) return "Paused";
    if (schedule.isError && !schedule.data) return "Unavailable";
    if (schedule.isPending) return "Loading";
    const next = schedule.data?.next_run_at;
    if (next && schedule.data) return formatAbsoluteInZone(next, schedule.data.timezone) ?? formatAbsolute(next, timeZone);
    return schedule.isError ? "Unavailable" : "Not scheduled";
  }
  return (
    <dl className="grid grid-cols-2 gap-3 border-b border-line px-4 py-3 text-[13px] sm:px-6 md:grid-cols-4 [&_dt]:mb-1 [&_dt]:text-xs [&_dt]:text-fg-muted">
      <div><dt>Latest run</dt><dd>{runs[0] ? <OperationStateLabel state={runs[0].state} /> : "No recent run"}</dd></div>
      <div><dt>Last success</dt><dd>{success ? <RelativeTime value={success.created_at} /> : "None in history"}</dd></div>
      <div><dt>Schedule{schedule.data?.timezone && " (" + schedule.data.timezone + ")"}</dt><dd>
        <Link to="/resources/$resourceId/schedule" params={{resourceId:workload.id}} className={linkClass}>
          {schedule.isError ? "Check schedule" : schedule.isPending ? "Loading" : schedule.data.cron || "Off"}
        </Link>
      </dd></div>
      <div><dt>Next run</dt><dd>{nextRun()}</dd></div>
    </dl>
  );
}

function ConnectionPath({ workload }: { workload: Workload }) {
  const db = workload.database;
  const graph = useQuery(connectionGraphQuery(workload.project_id, workload.environment_id));
  const incoming = graph.data?.connections.filter(edge => edge.target.id === workload.id);
  if (!db) return null;
  return (
    <Section title="Connection path" actions={<Link to="/resources/$resourceId/database" params={{resourceId:workload.id}} className={linkClass}>Manage connections</Link>}>
      <div className="grid items-center gap-4 text-[13px] wrap-anywhere md:grid-cols-3 md:divide-x md:divide-line">
        <div>
          <h3 className="mb-1 text-xs text-fg-muted">Private connections</h3>
          {graph.isPending ? "Loading connections" : graph.isError ? (
            <QueryError what="private connections" error={graph.error} onRetry={() => void graph.refetch()} />
          ) : !incoming?.length ? "No incoming connections" : (
            <ul className="divide-y divide-line">
              {incoming.map(({id, source, state, port}) => (
                <li key={id} className="flex flex-wrap justify-between gap-2 py-1 pr-3">
                  {source.id && !source.restricted ? (
                    <Link className={linkClass} to="/resources/$resourceId" params={{resourceId:source.id}}>{endpointLabel(source)}</Link>
                  ) : endpointLabel(source)}
                  <span>Port {port}</span><StatusLabel {...connectionStates[state]} />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div><h3 className="text-xs text-fg-muted">Private endpoint</h3><span className="font-mono">{db.private_host ?? db.host}:{db.port}</span></div>
        <div><h3 className="text-xs text-fg-muted">{engineName(db.engine)} {db.version}</h3>{workload.name}
          <Link className={linkClass+" ml-3"} to="/resources/$resourceId/backups" params={{resourceId:workload.id}}>Backups</Link>
        </div>
      </div>
    </Section>
  );
}

export function ResourceOverview() {
  const workload = useResource();
  const operations = useQuery(workloadOperationsQuery(workload.id));
  const projects = useQuery(projectsQuery);
  const kind = workloadKind(workload.kind);
  const active = operations.data ? activeOperation(operations.data, workload.id) : undefined;
  const runtime = useQuery(workloadRuntimeQuery(workload.id, Boolean(active)));
  const history = operations.data ?? [];
  const wide = useMediaQuery("(min-width: 80rem)");
  const deployments = history.filter(op => op.action === "deploy" || op.action === "rollback");
  const recent = kind === "job" ? deployments : history;
  const [selectedOutput, setSelectedOutput] = useState("");
  const selected = deployments.find(op => op.id === selectedOutput);
  const latest = selected ?? active ?? latestDeploymentOperation(history, workload.id);
  const [showOutput, setShowOutput] = useState(false);
  const timeZone = useDisplayTimeZone();
  const failureShown = !wide && !selected && Boolean(latest?.result?.error);
  const outputLabel = kind === "job" ? "Last run" : "Deployment output";
  const output = (
        <Section title={selected ? "Earlier output" : active ? "Active operation" : kind === "job" ? "Last run" : "Latest deployment output"}>
          <div className="space-y-4">
          {deployments.length > 1 && (
            <Select aria-label="Choose operation output" value={selected?.id ?? ""} onChange={event => setSelectedOutput(event.target.value)}>
              <option value="">Follow latest</option>
              {deployments.slice(1).map(op => <option key={op.id} value={op.id}>{actionLabels[op.action]} / {formatAbsolute(op.created_at, timeZone)} / {stateLabels[op.state]}</option>)}
            </Select>
          )}
          {operations.isPending ? (
            <p className="text-[13px] text-fg-muted">Loading operations</p>
          ) : operations.isError && !operations.data ? (
            <QueryError what="operations" error={operations.error} onRetry={() => void operations.refetch()} retrying={operations.isFetching} />
          ) : latest ? (
            <LatestOperation key={latest.id} operation={latest} kind={kind} />
          ) : (
            <p className="text-[13px] text-fg-muted">
              {noOutputMessage(workload, runtime.isError ? undefined : runtime.data?.containers)}
            </p>
          )}
          </div>
        </Section>
  );
  return (
    <>
      <StagedRollout workload={workload} operationActive={Boolean(active)} />
      {kind === "job" && <RunSummary workload={workload} runs={deployments} />}
      {!wide && latest && !selected && (
        <div className="px-4 pt-5 empty:hidden sm:px-6">
          <OperationResultNotice operation={latest} action={<Button size="sm" onClick={() => setShowOutput(true)}>Open output</Button>} />
        </div>
      )}
      <div className="grid min-w-0 gap-x-4 xl:grid-cols-2 xl:px-6 xl:[&_section]:px-0">
        <Section title="Container logs" actions={!failureShown && <Button className="xl:hidden!" size="sm" onClick={() => setShowOutput(true)}>{outputLabel}</Button>}>
          <ContainerLogs key={workload.id} workloadId={workload.id} />
        </Section>
        {wide && <div className="min-w-0">{output}</div>}
      </div>
      <Dialog drawer open={!wide && showOutput} onClose={()=>setShowOutput(false)} title={workload.name}>{output}</Dialog>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <Section
          title="Containers"
          description={kind === "job" ? "Containers from the latest run. An exited job container is expected after a run completes." : "Live Docker state on the node."}
          flush
        >
          <RuntimeContainers workloadId={workload.id} kind={kind} operationActive={Boolean(active)} manuallyStopped={workload.manually_stopped} />
        </Section>
        <Notes key={workload.id} scope="resource" id={workload.id} canEdit={can(workload.permissions, "edit")} />
      </div>
      <Section title="Details">
        <DefinitionList
          compact
          items={[
            { term: "Placement", value: <PlacementLink workload={workload} projects={projects.data} /> },
            { term: "Type", value: resourceTypeLabel(workload.kind) },
            ...(workload.database
              ? [
                  { term: "Engine", value: `${engineName(workload.database.engine)} ${workload.database.version}` },
                  {
                    term: "Connection",
                    value: (
                      <Link to="/resources/$resourceId/database" params={{ resourceId: workload.id }} className="rounded font-mono text-xs break-all underline underline-offset-4">
                        {workload.database.host}:{workload.database.port}
                      </Link>
                    ),
                  },
                ]
              : [{ term: "Source", value: workload.source ? <span className="font-mono text-xs break-all">{workload.source.repository}</span> : "Compose file" }]),
            ...(workload.source ? [{ term: "Branch", value: <span className="font-mono text-xs">{workload.source.branch}</span> }] : []),
            ...(kind === "service" && !workload.database
              ? [
                  {
                    term: "Domains",
                    value: workload.routes?.length ? (
                      <div className="space-y-1">
                        {workload.routes.map((item) =>
                          isTransportRoute(item) ? (
                            <span key={`${item.protocol}-${item.policy?.listener ?? ""}`} className="block break-words">
                              {transportSummary(item)}
                            </span>
                          ) : !isLinkableRoute(item) ? (
                            <span key={`${item.domain}${item.policy?.path_prefix ?? ""}`} className="block font-mono text-xs break-all">
                              {item.domain}
                            </span>
                          ) : (
                            <a key={`${item.domain}${item.policy?.path_prefix ?? ""}`} className="block break-all underline underline-offset-4" href={`https://${item.domain}`} target="_blank" rel="noreferrer">
                              {item.domain}
                            </a>
                          ),
                        )}
                      </div>
                    ) : (
                      <Link to="/resources/$resourceId/domains" params={{ resourceId: workload.id }} className="rounded text-fg-muted underline underline-offset-4 hover:text-fg">
                        None
                      </Link>
                    ),
                  },
                ]
              : []),
            {
              term: "Variables",
              value: (
                <Link to="/resources/$resourceId/environment" params={{ resourceId: workload.id }} className="rounded underline underline-offset-4">
                  {workload.environment_keys.length === 0 ? "None" : countLabel(workload.environment_keys.length, "variable")}
                </Link>
              ),
            },
          ]}
        />
      </Section>
    </div>
    {workload.database && <ConnectionPath workload={workload} />}
    {recent.length > 0 && <Section title={kind === "job" ? "Run history" : "Recent operations"} flush>
      <OperationsTable operations={recent.slice(0,6)} history={history} caption="Recent operations" />
    </Section>}
    </>
  );
}

export function ResourceLogs() {
  const workload = useResource();
  const operations = useQuery(workloadOperationsQuery(workload.id));
  const active = operations.data ? activeOperation(operations.data, workload.id) : undefined;
  const nodes = useQuery(nodesQuery);
  const node = nodes.data?.find((item) => item.id === workload.node_id);
  return (
    <>
      <Section title="Live tail" description="Output from every container, merged in timestamp order and read directly from the node. Kept only on this page, never stored by Cove.">
        <LiveLogs workloadId={workload.id} supported={node ? Boolean(node.capabilities?.structured_logs) : undefined} />
      </Section>
      <Section title="Stored log history" description="Lines Cove collected from the containers and kept under the instance retention settings. Search and filters apply to all stored lines, 500 per page." flush>
        <LogHistory workloadId={workload.id} />
      </Section>
      <Section title="Run a command" width="form" description="Run one bounded command in a running container of this resource, for example a migration or a status check. Only editors who can read secrets can run commands.">
        {can(workload.permissions, "edit") && can(workload.permissions, "read_secrets") ? (
          <ResourceExec key={workload.id} workload={workload} operationActive={Boolean(active)} />
        ) : (
          <p className="text-[13px] text-fg-muted">Your access to this resource does not include running commands. Ask a team administrator for editor access that includes reading secrets.</p>
        )}
      </Section>
    </>
  );
}

export function ResourceMetrics() {
  const workload = useResource();
  return (
    <>
      <Section title="Metric history" description="Container usage recorded by Cove, with deploys and rollbacks." flush>
        <WorkloadMetricHistory workloadId={workload.id} />
      </Section>
      {workloadKind(workload.kind) !== "job" && <RouteTraffic workloadId={workload.id} />}
    </>
  );
}

export function ResourceOperations() {
  const workload = useResource();
  const operations = useQuery(workloadOperationsQuery(workload.id));
  const history = useMemo(() => (operations.data ?? []).filter((operation) => operation.workload_id === workload.id), [operations.data, workload.id]);
  return (
    <Section title="Operation history" description="The 100 most recent operations for this resource." flush>
      {operations.isPending ? (
        <LoadingRows label="Loading operations" rows={3} />
      ) : operations.isError && !operations.data ? (
        <div className="p-3">
          <QueryError what="operations" error={operations.error} onRetry={() => void operations.refetch()} retrying={operations.isFetching} />
        </div>
      ) : history.length > 0 ? (
        <OperationHistory key={workload.id} history={history} />
      ) : (
        <p className="px-4 py-4 text-[13px] text-fg-muted">No operations in the recent history.</p>
      )}
    </Section>
  );
}

export function ResourceBackups() {
  const workload = useResource();
  const operations = useQuery(workloadOperationsQuery(workload.id));
  const active = operations.data ? activeOperation(operations.data, workload.id) : undefined;
  const nodes = useQuery(nodesQuery);
  const node = nodes.data?.find((item) => item.id === workload.node_id);
  const { hold } = useEnvironmentHold(workload);
  const idle = useIdleState(workload);
  if (workloadKind(workload.kind) === "job") {
    return <EmptyState title="Backups are not available for jobs">Backup policies apply to long-running services with persistent data.</EmptyState>;
  }
  return (
    <>
      <Section width="form" title="Backups" description="Encrypted snapshots of writable volumes and bind mounts, or online database dumps. Volume snapshots stop containers briefly for consistency.">
        <Backups workloadName={workload.name} workloadId={workload.id} busy={Boolean(active)} rights={backupRights(workload.permissions)} support={{ retention: node ? Boolean(node.capabilities?.backup_retention) : undefined, instanceEngines: node ? Boolean(node.capabilities?.extended_logical_backups) : undefined, transfers: node ? Boolean(node.capabilities?.backup_transfers) : undefined, snapshots: node ? Boolean(node.capabilities?.filesystem_snapshots) : undefined, nodeName: node?.name }} restoreHeld={holdReason(hold, "restore", "Restoring, verifying and copying backups")} verifyHeld={holdReason(hold, "drill", "Verifying and copying backups")} database={workload.database ?? undefined} />
      </Section>
      {pitrApplies(workload) && (
        <Section width="form" title="PostgreSQL point-in-time recovery" description="Continuous WAL capture with periodic base backups, restored to a chosen time as a new resource. Separate from the backups above.">
          <PostgresPITR workloadId={workload.id} managed={Boolean(workload.database)} busy={Boolean(active)} rights={pitrRights(workload.permissions)} nodeName={node?.name} captureHeld={holdReason(hold, "restart", "Changing capture or taking a base backup") ?? idleReason(idle.hold, "deploy", "Changing capture or taking a base backup") ?? undefined} restoreHeld={holdReason(hold, "restore_copy", "Restoring to a new resource") ?? undefined} />
        </Section>
      )}
    </>
  );
}

function RemovalCheck({ workload }: { workload: Workload }) {
  const history = useQuery(workloadOperationsQuery(workload.id));
  const active = Boolean(history.data && activeOperation(history.data, workload.id));
  const runtime = useQuery(workloadRuntimeQuery(workload.id, active));
  if (history.isPending) return <LoadingRows label="Checking active operations" rows={1} />;
  if (history.isError) return <QueryError what="active operations" error={history.error} onRetry={()=>void history.refetch()} retrying={history.isFetching} />;
  if (active) return <Notice title="Wait for the active operation to finish" />;
  if (runtime.isError) return <QueryError what="container states" error={runtime.error} onRetry={()=>void runtime.refetch()} retrying={runtime.isFetching} />;
  if (!runtime.data) return <LoadingRows label="Checking container states" rows={1} />;
  const live = runtime.data.containers.filter(c=>!["exited", "created", "dead"].includes(c.state));
  if (live.length) return (
    <div className="space-y-3">
      <Notice tone="warn" title={`Stop ${workload.name} before deleting it`}>
        {live.map(c=>c.name).join(", ")} must stop first. Use Stop in the resource header, then check again.
      </Notice>
      <Button onClick={()=>void runtime.refetch()} pending={runtime.isFetching}>Check again</Button>
      <Button variant="danger" disabled>Delete resource</Button>
    </div>
  );
  return <DeleteResource kind="workload" id={workload.id} />;
}

export function ResourceSettings() {
  const workload = useResource();
  const session = useSession();

  const publishesTemplates = Boolean(session?.is_admin) || managesTeam(currentTeam(session));
  if (!can(workload.permissions, "edit")) {
    return (
      <EmptyState title="Settings need editor access">
        You can view and {can(workload.permissions, "operate") ? "operate" : "read"} this resource. Ask a team owner or admin for editor access to change its placement, clone or
        delete it.
      </EmptyState>
    );
  }
  return (
    <>
      <ResourceMove workload={workload} />
      {workload.database && (
        <div className="px-4 pt-5 sm:px-6">
          <div className="max-w-3xl">
            <Notice title="Cloning a database">The copy gets freshly generated credentials, a new private hostname and empty storage. Data is not copied; use a backup's separate recovery copy to carry data.</Notice>
          </div>
        </div>
      )}
      <Clone kind="resource" id={workload.id} name={workload.name} />
      {publishesTemplates && !workload.preview_source_id && !workload.database && <SaveAsTemplate workloadId={workload.id} workloadName={workload.name} />}
      <Section width="form" title="Danger zone" tone="danger">
        <RemovalCheck workload={workload} />
      </Section>
    </>
  );
}
