import { ViewSwitcher } from "../components/ViewSwitcher";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { errorMessage, request } from "../api/client";
import { nodesQuery, workloadOperationsQuery, workloadRuntimeQuery } from "../api/queries";
import { AlertObservations } from "../components/AlertObservations";
import { ContainerLogs } from "../components/Runtime";
import { LogViewer } from "../components/LogViewer";
import { RuntimeDrift } from "../components/RuntimeDrift";
import { Notice, Section } from "../components/ui";
import { containerStatus } from "../lib/containers";
import { actionLabels, isActive, stateLabels, workloadKind } from "../lib/operations";
import { useResource } from "./workload-detail";
import { AbsoluteTime } from "../components/RelativeTime";

export function Troubleshooting() {
 const resource = useResource();
 const nodes = useQuery(nodesQuery);
 const operations = useQuery(workloadOperationsQuery(resource.id));
 const latest = operations.isError ? undefined : operations.data?.find(item => item.workload_id === resource.id);
 const runtime = useQuery(workloadRuntimeQuery(resource.id, Boolean(latest && isActive(latest.state))));
 const backups = useQuery({ queryKey: ["backups", resource.id], queryFn: ({ signal }) => request<{ backups: { id: string; created_at: string; verified_at?: string }[] }>("GET", `/api/workloads/${resource.id}/backups`, undefined, signal) });
 const [logs, setLogs] = useState<"operation" | "containers">("operation");
 const node = nodes.isError ? undefined : nodes.data?.find(item => item.id === resource.node_id);
 const latestBackup = backups.isError ? undefined : backups.data?.backups.toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
 return <div className="space-y-5">
  <Section title="Troubleshooting" description="Current observations and the last recorded operation. These checks do not execute commands or change the resource.">
   <ul className="divide-y divide-line text-sm">
    <li className="space-y-1 py-3"><p className="font-medium">Intended state</p><p className="text-fg-muted">{resource.manually_stopped ? "Manually stopped. Automatic deployment and scheduled jobs must not start it." : "No manual stop is recorded."}</p></li>
    <li className="space-y-1 py-3"><p className="font-medium">Worker connectivity</p><p className="text-fg-muted">{node ? <>{node.name}: {node.state}. Last checked {node.last_checked_at ? <AbsoluteTime value={node.last_checked_at} /> : "never"}.</> : nodes.isError ? errorMessage(nodes.error) : "Node status is unavailable."}</p>{node && node.state !== "ready" && <p>Verify the node connection before retrying a deployment.</p>}</li>
    <li className="space-y-1 py-3"><p className="font-medium">Containers</p>{runtime.isError ? <Notice tone="error">Current container state unavailable: {errorMessage(runtime.error)}</Notice> : !runtime.data ? <p className="text-fg-muted">Reading current container state…</p> : runtime.data.containers.length === 0 ? <p>No containers found. Check deployment output and whether the resource has been deployed.</p> : <ul className="space-y-2">{runtime.data.containers.map(container => { const status = containerStatus(container, resource.kind === "job" ? "job" : "service", { manuallyStopped: resource.manually_stopped || (runtime.data.suspension?.reason === "manual_stop" && runtime.data.suspension.phase === "paused"), idleSleeping: runtime.data.suspension?.reason === "idle" && runtime.data.suspension.phase !== "resuming" }); return <li key={container.id} className="break-words"><span className="font-mono text-xs">{container.name}</span>: {status.label} — {container.status}{status.tone === "bad" && <p className="text-bad">Inspect the container logs and its Compose healthcheck. A successful deploy does not prove the application is currently healthy.</p>}</li>; })}</ul>}</li>
    <li className="space-y-1 py-3"><p className="font-medium">Latest operation</p>{operations.isError ? <Notice tone="error">{errorMessage(operations.error)}</Notice> : latest ? <><Link to="/operations/$operationId" params={{ operationId: latest.id }} className="underline">{actionLabels[latest.action]}: {stateLabels[latest.state].toLowerCase()}</Link>{latest.result?.error && <p className="break-words text-bad">{latest.result.error}</p>}</> : <p className="text-fg-muted">No operation recorded.</p>}</li>
    <li className="space-y-1 py-3"><p className="font-medium">Recovery point</p>{backups.isError ? <p className="text-fg-muted">Backup status unavailable: {errorMessage(backups.error)}</p> : latestBackup ? <p>Latest backup: <AbsoluteTime value={latestBackup.created_at} />. {latestBackup.verified_at ? <>Restore verified <AbsoluteTime value={latestBackup.verified_at} />.</> : "This backup has no successful restore drill recorded."}</p> : <p className="text-fg-muted">No backup snapshot available. Check the Backups page before making data changes.</p>}</li>
   </ul>
   <div className="flex flex-wrap gap-4 border-t border-line pt-3 text-sm"><Link to="/resources/$resourceId/environment" params={{ resourceId: resource.id }} className="underline">Environment variables</Link><Link to="/resources/$resourceId/source" params={{ resourceId: resource.id }} className="underline">{resource.kind === "database" ? "Configuration" : "Source"}</Link><Link to="/resources/$resourceId/preflight" params={{ resourceId: resource.id }} className="underline">Run deployment preflight</Link><Link to="/resources/$resourceId/configuration-history" params={{ resourceId: resource.id }} className="underline">Inspect configuration changes</Link><Link to="/resources/$resourceId/domains" params={{ resourceId: resource.id }} className="underline">Inspect domains</Link></div>
  </Section>
  {workloadKind(resource.kind) === "service" && <RuntimeDrift workloadId={resource.id} />}
  {resource.kind !== "job" && <AlertObservations workload={resource} node={node} />}
  <Section title="Diagnostic logs">
   <ViewSwitcher label="Diagnostic output" value={logs} onChange={setLogs} options={[
    { value: "operation", label: "Latest operation" },
    { value: "containers", label: "Container logs" },
   ]} />
   <div className="min-w-0 pt-3">
    {logs === "containers" ? <ContainerLogs workloadId={resource.id} /> :
     latest ? <LogViewer operationId={latest.id} active={isActive(latest.state)} /> :
     <p className="text-xs text-fg-muted">{operations.isPending ? "Looking up the latest operation..." : operations.isError ? "Operation unavailable." : "No operation recorded."}</p>}
   </div>
  </Section>
 </div>;
}
