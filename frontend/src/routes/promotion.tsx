import { Dialog } from "../components/ConfirmDialog";
import { Select } from "../components/Select";
import { formText } from "../lib/form-data";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState, type FormEvent } from "react";
import { errorMessage, isStatus, request } from "../api/client";
import { keys, workloadOperationsQuery, workloadsQuery } from "../api/queries";
import { Button, Field, Notice, QueryError, Section } from "../components/ui";
import { useOnline } from "../lib/hooks";
import { actionLabels, activeOperation, stateLabels } from "../lib/operations";
import { can } from "../lib/permissions";
import { inputClass, linkClass } from "../lib/styles";
import { useResource } from "./workload-detail";
import { AbsoluteTime } from "../components/RelativeTime";
import { formatAbsolute } from "../lib/format";
import { useDisplayTimeZone } from "../lib/timezone";
import { ReasonField } from "../components/ReasonField";
import { reasonError, withReason } from "../lib/operations";
import { useEnvironmentHold } from "../components/EnvironmentSuspension";
import { holdReason } from "../lib/suspension";
import { useIdleState } from "../components/IdleSleep";
import { idleReason } from "../lib/idle";

// The server rejects promotion while either resource has a queued or running operation, so the form
// waits for both. An unknown status (loading or failed) also blocks, because it may hide an active one.
function useOperationGate(workloadId: string, label: string) {
 const operations = useQuery({ ...workloadOperationsQuery(workloadId), enabled: Boolean(workloadId) });
 const active = operations.data ? activeOperation(operations.data, workloadId) : undefined;
 const blocked = Boolean(workloadId) && (!operations.data || operations.isError || Boolean(active));
 const status = !workloadId ? null
  : operations.isError ? <QueryError what={`${label} operations`} error={operations.error} onRetry={() => void operations.refetch()} retrying={operations.isFetching} />
  : operations.isPending ? <p className="text-xs text-fg-muted">Checking for active operations on the {label}…</p>
  : active ? <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted"><span>The {label} has a {actionLabels[active.action].toLowerCase()} operation {stateLabels[active.state].toLowerCase()}. Promotion is available when it finishes.</span><Link to="/operations/$operationId" params={{ operationId: active.id }} className={linkClass}>View operation</Link></p>
  : null;
 return { blocked, status };
}

export function Promotion() {
 const timeZone = useDisplayTimeZone();
 const target = useResource();
 const client = useQueryClient();
 const online = useOnline();
 const [source, setSource] = useState("");
 const [reason, setReason] = useState("");
 const [review, setReview] = useState(false);
 const [releaseId, setReleaseId] = useState("");
 const [repository, setRepository] = useState("");
 const statusId = useId();
 const resources = useQuery(workloadsQuery);
 const releases = useQuery({ queryKey: ["promotion-releases", source], queryFn: ({ signal }) => request<{ releases: { id: string; created_at: string }[] }>("GET", `/api/workloads/${source}/releases`, undefined, signal), enabled: Boolean(source) });
 const sourceGate = useOperationGate(source, "source resource");
 const targetGate = useOperationGate(target.id, "target resource");
 const idle = useIdleState(target);
 const held = holdReason(useEnvironmentHold(target).hold, "promote_release", "Promoting a release") ?? idleReason(idle.hold, "promote_release", "Promoting a release");
 const promote = useMutation({
  mutationFn: (input: { source_id: string; release: string; registry_repository: string; reason?: string }) => request<{ id: string }>("POST", `/api/workloads/${target.id}/promote`, input),
  onSuccess: async () => { await client.invalidateQueries({ queryKey: keys.operations }); },
  // A 409 means an operation started after the last poll; refresh so the form shows it.
  onError: async error => { if (isStatus(error, 409)) await client.invalidateQueries({ queryKey: keys.operations }); },
 });
 const targetEnvironment = resources.data?.find(item => item.id === target.id)?.environment ?? "Project resource";
 const origin = resources.data?.find(item => item.id === source);
 const release = releases.data?.releases.find(item => item.id === releaseId);
 const blocked = sourceGate.blocked || targetGate.blocked || Boolean(held) || resources.isError || releases.isError || !online || !origin || origin.project_id !== target.project_id || origin.kind === "job" || !release || !can(target.permissions, "edit") || !can(origin.permissions, "edit") || Boolean(reasonError(reason));
 function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (blocked || promote.isPending) return; if (!review) { setReview(true); return; } setReview(false); const data = new FormData(event.currentTarget); promote.mutate(withReason({ source_id: source, release: formText(data, "release"), registry_repository: formText(data, "repository").trim() }, reason)); }
 return <Section width="form" title="Promote a release" description="Deploy the exact service images from another resource in this project. Both resources must have identical Compose service names. The target keeps its own Compose settings, variables, networks, routes, and storage. Images are never rebuilt or substituted if unavailable.">
  <form onSubmit={submit} className="space-y-4">
   <Notice tone="warn">Promotion deploys every service image and may restart containers. It does not copy database contents or undo schema changes. Review target settings and backups before promoting.</Notice>
   <Field id="promotion-source" label="Source resource"><Select id="promotion-source" className={inputClass} value={source} onChange={event => { setSource(event.target.value); setReleaseId(""); setRepository(""); }} required><option value="">Select resource</option>{resources.data?.filter(item => item.id !== target.id && item.project_id === target.project_id && item.kind !== "job" && can(item.permissions, "edit")).map(item => <option key={item.id} value={item.id}>{item.environment ?? "Project resource"} / {item.name}</option>)}</Select></Field>
   <Field id="promotion-release" label="Source release"><Select id="promotion-release" name="release" key={source} value={releaseId} onChange={event => setReleaseId(event.target.value)} className={inputClass} required disabled={!releases.data}><option value="">Select successful retained release</option>{releases.data?.releases.map(release => <option key={release.id} value={release.id}>{formatAbsolute(release.created_at, timeZone)} · {release.id}</option>)}</Select></Field>
   <Field id="promotion-repository" label="Registry repository" optional hint="For images built locally and promotion to another node, enter a repository such as your-org/cove-releases. Cove publishes to the registry assigned to the source and uses immutable digests. Leave empty for same-node promotion or images already published."><input id="promotion-repository" name="repository" value={repository} onChange={event => setRepository(event.target.value)} className={inputClass} maxLength={200} /></Field>
   <ReasonField id="promotion-reason" value={reason} onChange={setReason} />
   {(resources.isError || releases.isError) && <Notice tone="error">{errorMessage(resources.error ?? releases.error)}</Notice>}
   {promote.isError && <Notice tone={isStatus(promote.error, 409) ? "warn" : "error"}>{errorMessage(promote.error)}</Notice>}
   {promote.data && <Notice title="Promotion queued"><Link to="/operations/$operationId" params={{ operationId: promote.data.id }} className="underline">View deployment</Link></Notice>}
   <div id={statusId} className="space-y-2 empty:hidden">{held && <p className="text-xs text-fg-muted">{held}</p>}{sourceGate.status}{targetGate.status}</div>
   {releases.data?.releases.length === 0 && <Notice>No successful retained releases for this source.</Notice>}
   {origin && <div className="grid gap-3 border-y border-line py-3 text-[13px] sm:grid-cols-2">
    <div className="break-all"><p className="text-xs text-fg-muted">Source images</p>{origin.name} · {origin.environment || "Project resource"}</div>
    <div className="break-all"><p className="text-xs text-fg-muted">Target configuration</p>{target.name} · {targetEnvironment}</div>
    <p className="text-xs text-fg-muted sm:col-span-2">{origin.node_id === target.node_id ? "Same node" : "Cross-node promotion requires published images."}</p>
   </div>}
   <div className="flex flex-wrap justify-end gap-2">
    <Button type="submit" pending={promote.isPending} disabled={blocked} variant="primary" aria-describedby={statusId}>Review promotion</Button>
   </div>
   <Dialog open={review} drawer title="Review promotion" onClose={() => setReview(false)} footer={<>
    <Button onClick={() => setReview(false)}>Back</Button>
    <Button type="submit" variant="primary" disabled={blocked || promote.isPending}>Promote release</Button>
   </>}>
    <dl className="divide-y divide-line break-all">
     <div className="py-3"><dt>From {origin?.name}</dt><dd className="font-mono text-xs">{releaseId}</dd></div>
     <div className="py-3"><dt>Deploy to</dt><dd>{target.name} · {targetEnvironment}</dd></div>
     <div className="py-3"><dt>Release created</dt><dd>{release ? <AbsoluteTime value={release.created_at} /> : "Unavailable"}</dd></div>
     <div className="py-3"><dt>Registry repository</dt><dd>{repository.trim() || "Not specified"}</dd></div>
     <div className="py-3"><dt>Reason</dt><dd>{reason || "Not specified"}</dd></div>
    </dl>
    {blocked && <Notice tone="error">The selected release cannot be submitted. Go back to check availability and access.</Notice>}
    <p className="mb-3">The server checks service names and image availability when you submit.</p>
    <Notice tone="warn">Containers may restart. The target keeps its configuration and data.</Notice>
   </Dialog>
   {promote.isPending && <p className="text-sm text-fg-muted">Preparing immutable image references. Publishing images can take several minutes.</p>}
  </form>
 </Section>;
}
