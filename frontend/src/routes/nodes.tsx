import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus, RefreshCw, Server } from "lucide-react";
import { errorMessage } from "../api/client";
import { useEnableLocalNode, useVerifyNode } from "../api/mutations";
import { useState } from "react";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { projectsQuery } from "../api/projects";
import { findPlacement } from "../lib/hierarchy";
import { nodesQuery, workloadsQuery } from "../api/queries";
import type { Node } from "../api/types";
import { LocalNodeButton, LocalNodeResult } from "../components/LocalNode";
import { ExpiryTime, RelativeTime } from "../components/RelativeTime";
import { NodeStateLabel } from "../components/status";
import { nodeStates } from "../lib/nodes";
import { ClientPagination } from "../components/ListPagination";
import { Button, EmptyState, LoadingRows, PageHeader, QueryError, Section } from "../components/ui";
import { SharedNodeWarning } from "../components/Access";
import { Bastions } from "../components/Bastions";
import { CloudServers, ProviderTokens } from "../components/NodeProviders";
import { countLabel } from "../lib/hierarchy";
import { useSession } from "../lib/session";
import { useNow } from "../lib/hooks";
import { buttonClass, inputClass, listLinkClass, tableHeadClass, tableRowClass } from "../lib/styles";
import { canVerify, nodeAddress, platform } from "../lib/nodes";

type VerifyMutation = ReturnType<typeof useVerifyNode>;

// Same thresholds as Meter.
function UsageValue({ percent }: { percent?: number }) {
  if (percent === undefined) return <dd>Unknown</dd>;
  if (percent >= 100) return <dd className="font-medium text-bad">{percent}% full</dd>;
  if (percent >= 80) return <dd className="font-medium text-warn">{percent}% high</dd>;
  return <dd>{percent}%</dd>;
}

function Usage({node}: {node:Node}) {
  const now = useNow(10_000);
  const metrics = node.capabilities?.metrics;
  if (!metrics || node.state !== "ready" || !(now - Date.parse(metrics.sampled_at) < 180_000)) {
    return <span className="text-xs text-fg-subtle">Usage unavailable</span>;
  }
  const used = (total:number, available:number) => total > 0 ? Math.round(100 * (1 - available / total)) : undefined;
  return <dl className="flex flex-wrap gap-3 text-xs tabular-nums">
    <div><dt className="text-fg-muted">CPU</dt><UsageValue percent={Math.round(metrics.cpu_percent)} /></div>
    <div><dt className="text-fg-muted">Memory</dt><UsageValue percent={used(metrics.memory_total, metrics.memory_available)} /></div>
    <div><dt className="text-fg-muted">Disk</dt><UsageValue percent={used(metrics.disk_total, metrics.disk_available)} /></div>
  </dl>;
}

function VerifyCell({ node, verify }: { node: Node; verify: VerifyMutation }) {
  const current = verify.variables === node.id;
  if (!canVerify(node)) {
    return <span className="text-xs text-fg-subtle">Awaiting setup</span>;
  }
  const pending = current && verify.isPending;
  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="ghost" size="sm" onClick={() => verify.mutate(node.id)} pending={pending} aria-label={`Verify ${node.name}`}>
        {!pending && <RefreshCw aria-hidden className="size-3.5" />}
        Verify
      </Button>
      {current && verify.isError && (
        <span role="alert" className="max-w-48 text-right text-xs text-bad">
          {errorMessage(verify.error)}
        </span>
      )}
    </div>
  );
}

function NodeStatus({ node }: { node: Node }) {
  return (
    <>
      <NodeStateLabel state={node.state} />
      {node.enrollment_expires_at && <p className="mt-1 text-xs text-fg-muted"><ExpiryTime subject="Setup command" value={node.enrollment_expires_at} /></p>}
      <div className="mt-0.5 text-xs text-fg-subtle">
        {node.last_checked_at ? (
          <>
            Checked <RelativeTime value={node.last_checked_at} />
          </>
        ) : (
          "Not checked yet"
        )}
      </div>
    </>
  );
}

function NodeRow({ node, verify, admin, count }: { node: Node; verify: VerifyMutation; admin: boolean; count?: number }) {
  const capabilities = node.capabilities;
  return (
    <tr className={tableRowClass}>
      <td className="py-3 pr-4 pl-4 wrap-anywhere">
        <Link
          to="/nodes/$nodeId"
          params={{ nodeId: node.id }}
          className={listLinkClass}
        >
          {node.name}
        </Link>
        <div className="mt-0.5 font-mono text-xs text-fg-muted md:hidden">{nodeAddress(node)}</div>
        <div className="mt-0.5 text-xs text-fg-subtle xl:hidden">{platform(node) ?? "Not probed"}</div>
        {count !== undefined && <div className="text-xs text-fg-muted">{countLabel(count,"resource")}</div>}
        {admin && <div className="mt-2 xl:hidden"><Usage node={node} /></div>}
        {/* Phones show status as full-width lines here instead of a narrow column. */}
        <div className="mt-2 sm:hidden" title={nodeStates[node.state]?.description}>
          <NodeStatus node={node} />
        </div>
      </td>
      <td className="hidden py-3 pr-4 font-mono text-xs wrap-anywhere text-fg-muted md:table-cell">{nodeAddress(node)}</td>
      <td className="hidden py-3 pr-4 text-[13px] text-fg-muted xl:table-cell">
        {platform(node) ?? <span className="text-fg-subtle">Not probed</span>}
        {capabilities && <div className="text-xs text-fg-subtle">Docker {capabilities.docker || "unknown"} / Compose {capabilities.compose || "unknown"}</div>}
      </td>
      {admin && <td className="hidden py-3 pr-4 xl:table-cell"><Usage node={node} /></td>}
      <td className="hidden py-3 pr-4 sm:table-cell" title={nodeStates[node.state]?.description}>
        <NodeStatus node={node} />
      </td>
      {admin && (
        <td className="py-3 pr-4 text-right align-top sm:align-middle">
          <VerifyCell node={node} verify={verify} />
        </td>
      )}
    </tr>
  );
}

function AddNodeLink() {
  return (
    <Link to="/nodes/new" className={buttonClass("primary")}>
      <Plus aria-hidden className="size-3.5" />
      Add node
    </Link>
  );
}

function NoNodes({ admin }: { admin: boolean }) {
  if (!admin) return <EmptyState title="No nodes are assigned to this team">Ask an instance administrator to assign a node before creating resources.</EmptyState>;
  return (
    <EmptyState title="No nodes yet" action={<AddNodeLink />}>
      Add a Linux worker with systemd and OpenSSH. Cove generates a one-time setup command that installs the worker and registers its SSH host key.
    </EmptyState>
  );
}

function nodesDescription(admin: boolean) {
  return admin
    ? "Shared infrastructure for every team. The main node reaches workers over SSH with a pinned host key."
    : "Nodes assigned to this team. Instance administrators add, verify and assign nodes.";
}

export function NodesPage() {
  const [view, setView] = useState("list");
  const [search, setSearch] = useState("");
  const nodes = useQuery(nodesQuery);
  const workloads = useQuery(workloadsQuery);
  const visible = nodes.data?.filter(node => {
    const needle = search.trim().toLowerCase();
    return [node.name, nodeAddress(node), nodeStates[node.state]?.label].some(value => value?.toLowerCase().includes(needle)) ||
      workloads.data?.some(item => item.node_id === node.id && item.name.toLowerCase().includes(needle));
  }) ?? [];
  const verify = useVerifyNode();
  const local = useEnableLocalNode();
  const hasLocal = nodes.data?.some((node) => node.mode === "local") ?? true;
  const admin = useSession()?.is_admin ?? false;

  return (
    <>
      <PageHeader
        icon={<Server aria-hidden />}
        title="Nodes"
        description={nodesDescription(admin)}
        actions={
          admin && (
            <>
              {!hasLocal && <LocalNodeButton mutation={local} />}
              <AddNodeLink />
            </>
          )
        }
      />
      {(local.isError || local.isSuccess) && (
        <div className="px-4 pt-4 sm:px-6">
          <LocalNodeResult mutation={local} />
        </div>
      )}
      {nodes.isPending ? (
        <LoadingRows label="Loading nodes" />
      ) : nodes.isError && !nodes.data ? (
        <div className="px-4 py-5 sm:px-6">
          <QueryError what="nodes" error={nodes.error} onRetry={() => void nodes.refetch()} retrying={nodes.isFetching} />
        </div>
      ) : nodes.data.length === 0 ? (
        <NoNodes admin={admin} />
      ) : (
        <>
          {nodes.isRefetchError && (
            <div className="px-4 pt-4 sm:px-6">
              <QueryError what="the latest node state" error={nodes.error} onRetry={() => void nodes.refetch()} retrying={nodes.isFetching} />
            </div>
          )}
          <div className="px-4 pt-3 sm:px-6">
            <ViewSwitcher label="Node view" value={view} onChange={setView} options={[
              { value: "list", label: "List" }, { value: "map", label: "Placement map" },
            ]} />
          </div>
          {view === "list" && <div className="px-4 pt-4 sm:px-6">
            <input type="search" aria-label="Search nodes" className={inputClass + " max-w-md"} placeholder="Search name, address or resource" value={search} onChange={event => setSearch(event.target.value)} />
            {workloads.isError && <QueryError what="resources" error={workloads.error} onRetry={() => void workloads.refetch()} />}
            {visible.length === 0 && <p className="py-3 text-sm text-fg-muted">No matching nodes.</p>}
          </div>}
          {view === "map" ? <PlacementMap nodes={nodes.data} /> : [
            { label: "Needs attention", group: visible.filter(node => node.state === "ssh_verified" || node.state === "unreachable") },
            { label: "Setting up", group: visible.filter(node => node.state === "pending" || node.state === "enrolled") },
            { label: "Ready", group: visible.filter(node => node.state === "ready") },
          ].map(({label, group}) => group.length > 0 && (
          <Section key={label} title={label + " (" + group.length + ")"} flush>
            <ClientPagination rows={group} label={label + " node pages"} noun="nodes">
              {(rows) => (
            <table className="w-full table-fixed text-left">
              <caption className="sr-only">Nodes</caption>
              <thead>
                <tr className={tableHeadClass}>
                  <th scope="col" className="py-2 pr-4 pl-4 font-medium">
                    Name
                  </th>
                  <th scope="col" className="hidden w-44 py-2 pr-4 font-medium md:table-cell xl:w-1/6">
                    Address
                  </th>
                  <th scope="col" className="hidden w-1/5 py-2 pr-4 font-medium xl:table-cell">
                    Platform
                  </th>
                  {admin && <th scope="col" className="hidden w-1/5 py-2 pr-4 font-medium xl:table-cell">Usage</th>}
                  <th scope="col" className="hidden w-48 py-2 pr-4 font-medium sm:table-cell xl:w-1/6">
                    Status
                  </th>
                  {admin && (
                    <th scope="col" className="w-24 py-2 pr-4 text-right font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((node) => (
                  <NodeRow key={node.id} node={node} verify={verify} admin={admin} count={workloads.data?.filter(item => item.node_id === node.id).length} />
                ))}
              </tbody>
            </table>
              )}
            </ClientPagination>
          </Section>
          ))}
          {admin && (
            <div className="px-4 pt-5 sm:px-6">
              <SharedNodeWarning />
            </div>
          )}

        </>
      )}
      {admin && <CloudServers />}
      {admin && <ProviderTokens />}
      {admin && <Bastions />}
    </>
  );
}

function PlacementMap({ nodes }: { nodes: Node[] }) {
  const workloads = useQuery(workloadsQuery);
  const projects = useQuery(projectsQuery);
  if (workloads.isPending) return <LoadingRows label="Loading placements" />;
  if (workloads.isError) return <QueryError what="placements" error={workloads.error} onRetry={() => void workloads.refetch()} />;
  const rows = workloads.data.map(resource => ({
    resource, place: findPlacement(projects.data, resource.environment_id, resource.project_id),
  })).sort((a, b) => (a.place?.project.name ?? "").localeCompare(b.place?.project.name ?? ""));
  return <Section title={countLabel(rows.length, "resource")} description="Select a node or resource to inspect its configuration." flush>
    <div className="overflow-x-auto" role="region" aria-label="Resource placement" tabIndex={0}>
      <table className="w-full text-left text-[13px]">
        <thead><tr className={tableHeadClass}>
          <th className="sticky left-0 bg-surface p-3">Project / resource</th>
          {nodes.map(node => <th key={node.id} className="min-w-32 p-3">
            <Link to="/nodes/$nodeId" params={{nodeId:node.id}} className={listLinkClass}>{node.name}</Link>
            <div><NodeStateLabel state={node.state} /></div>
          </th>)}
        </tr></thead>
        <tbody>{rows.map(({resource, place}) => <tr className={tableRowClass} key={resource.id}>
          <th scope="row" className="sticky left-0 w-44 min-w-32 bg-surface p-3 font-normal">
            <Link to="/resources/$resourceId" params={{resourceId:resource.id}} className={listLinkClass}>{resource.name}</Link>
            <div className="text-xs text-fg-muted">{place ? place.project.name + " / " + (place.environment?.name ?? "Project resources") : "Project unavailable"}</div>
          </th>
          {nodes.map(node => <td key={node.id} className="p-3">{resource.node_id === node.id && <span className={node.state === "ready" ? "text-ok" : "text-warn"}>Placed</span>}</td>)}
        </tr>)}</tbody>
        <tfoot><tr className={tableRowClass}><th className="p-3">Total</th>
          {nodes.map(node => <td key={node.id} className="p-3">{countLabel(rows.filter(row => row.resource.node_id === node.id).length, "resource")}</td>)}
        </tr></tfoot>
      </table>
    </div>
  </Section>;
}
