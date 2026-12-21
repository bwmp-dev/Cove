import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { errorMessage, request } from "../api/client";
import type { Connection } from "../api/connections";
import { inventoryQuery } from "../api/queries";
import type { WorkloadSummary } from "../api/types";
import { useOnline } from "../lib/hooks";
import { isActive } from "../lib/operations";
import { can } from "../lib/permissions";
import { inputClass, listLinkClass } from "../lib/styles";
import { Checkbox } from "./Checkbox";
import { ConfirmDialog } from "./ConfirmDialog";
import { Select } from "./Select";
import { Button, Field, LoadingRows, Notice, QueryError } from "./ui";

interface Change { resource: WorkloadSummary; previous: string }

function blocked(resource: WorkloadSummary) {
  if (!can(resource.permissions, "edit")) return "View only";
  if (resource.last_operation && isActive(resource.last_operation.state)) return "Operation in progress";
}

function useAssignments() {
  const inventory = useQuery(inventoryQuery);
  const [limit, setLimit] = useState(15);
  const resources = inventory.data?.slice(0, limit) ?? [];
  const assignments = useQueries({queries: resources.map(resource => ({
    queryKey: ["resource-registry", resource.id],
    queryFn: ({signal}: {signal: AbortSignal}) => request<{registry_id:string}>("GET", `/api/workloads/${resource.id}/registry`, undefined, signal),
    retry: false,
  }))});
  return {inventory, resources, assignments, limit, setLimit};
}

export function RegistryUsage({id, onAssign, onRemove, deleting}: {
  id: string;
  onAssign: () => void;
  onRemove?: () => void;
  deleting: boolean;
}) {
  const {inventory, resources, assignments, limit, setLimit} = useAssignments();
  const online = useOnline();
  if (inventory.isPending) return <LoadingRows label="Loading resources" />;
  if (inventory.isError) return <QueryError what="resources" error={inventory.error} onRetry={() => void inventory.refetch()} />;
  const used = resources.filter((_, index) => assignments[index]?.data?.registry_id === id);
  const checking = assignments.some(query => query.isPending);
  const failed = assignments.filter(query => query.isError);
  const more = inventory.data.length > limit;
  return <section aria-label="Used by" className="space-y-3 border-t border-line pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Used by</h3>
      <Button size="sm" onClick={onAssign}>Use on resources</Button>
    </div>
    <p className="text-xs text-fg-muted">Private pulls and builds use these credentials on the next deployment.</p>
    <ul className="divide-y divide-line">
      {used.map(resource => <li key={resource.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <Link className={listLinkClass} to="/resources/$resourceId/registry" params={{resourceId:resource.id}}>{resource.name}</Link>
        <span className="text-xs text-fg-muted">{resource.project} / {resource.environment || "Project resources"} / {resource.node}</span>
      </li>)}
    </ul>
    {checking && <p role="status">Checking registry assignments...</p>}
    {failed.length > 0 && <Notice tone="warn" action={<Button size="sm" onClick={() => failed.forEach(query => void query.refetch())}>Retry</Button>}>
      Some assignments could not be checked.
    </Notice>}
    {more && <Button size="sm" onClick={() => setLimit(limit + 15)}>Check more resources ({resources.length} of {inventory.data.length})</Button>}
    {!more && !failed.length && !checking && !used.length && <p className="text-fg-muted">No visible resources use this registry.</p>}
    {onRemove && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <p className="max-w-prose text-xs text-fg-muted">Remove this registry from all resources before deleting it.</p>
      <Button size="sm" variant="danger" disabled={!online || deleting || checking || used.length > 0} onClick={onRemove}>Delete registry</Button>
    </div>}
  </section>;
}

export function RegistryAssignments({ registries, initialTarget = "" }: { registries: Connection[]; initialTarget?: string }) {
  const {inventory, resources, assignments, limit, setLimit} = useAssignments();
  const client = useQueryClient();
  const online = useOnline();
  const [target, setTarget] = useState(initialTarget);
  const [selected, setSelected] = useState<Change[]>([]);
  const [review, setReview] = useState(false);
  const name = (id: string) => id ? registries.find(r => r.id === id)?.name ?? "Unavailable registry" : "Public images";
  const save = useMutation({
    mutationFn: async (changes: Change[]) => {
      const results = [];
      for (const {resource, previous} of changes) {
        const url = `/api/workloads/${resource.id}/registry`;
        try {
          const live = await request<{registry_id:string}>("GET", url);
          if (live.registry_id !== previous) {
            results.push({resource, error: "Assignment changed. Review it again."});
          } else {
            await request("PUT", url, {registry_id: target});
            results.push({resource, error: null});
          }
        } catch (error) {
          results.push({resource, error: errorMessage(error)});
        }
        await client.invalidateQueries({queryKey: ["resource-registry", resource.id]});
      }
      return results;
    },
    onSuccess: () => {setReview(false); setSelected([]);},
  });

  if (inventory.isPending) return <LoadingRows label="Loading resources" />;
  if (inventory.isError) return <QueryError what="resources" error={inventory.error} onRetry={() => void inventory.refetch()} />;
  const groups = new Map<string, {resource: WorkloadSummary; index:number}[]>();
  resources.forEach((resource, index) => {
    const group = groups.get(resource.project_id) ?? [];
    group.push({resource, index});
    groups.set(resource.project_id, group);
  });
  const stale = selected.some(({resource, previous}) => {
    const index = resources.findIndex(item => item.id === resource.id);
    const live = resources[index];
    return !live || blocked(live) || assignments[index]?.isError || assignments[index]?.data?.registry_id !== previous;
  });
  const canApply = online && selected.length > 0 && !stale && registries.some(item => item.id === target);
  return <div className="max-w-4xl space-y-4 text-[13px]">
    <Field id="assignment-target" label="Use registry">
      <Select id="assignment-target" className={inputClass} disabled={save.isPending} value={target}
        onChange={event => {setTarget(event.target.value); setSelected([]); save.reset();}}>
        <option value="">Select a registry</option>
        {registries.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </Select>
    </Field>
    {resources.length === 0 && <p>No resources in this team.</p>}
    {Array.from(groups, ([id, rows]) => <fieldset key={id}>
      <legend className="pb-2 font-semibold">{rows[0]?.resource.project || id}</legend>
      {rows.map(({resource, index}) => {
        const query = assignments[index];
        const previous = query?.data?.registry_id;
        const reason = blocked(resource) || (query?.isError ? "Unavailable" : previous === undefined ? "Checking" : target && target === previous ? "Already assigned" : "");
        return <div key={resource.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-3">
          <label className="flex min-w-0 items-center gap-2 break-all">
            <Checkbox checked={selected.some(item => item.resource.id === resource.id)}
              disabled={save.isPending || !target || !!reason}
              onChange={event => {
                if (previous === undefined) return;
                setSelected(event.target.checked ? [...selected, {resource, previous}] : selected.filter(item => item.resource.id !== resource.id));
              }} />
            {resource.name} / {resource.environment || "Project resources"}
          </label>
          <span className="text-fg-muted">{reason} {previous !== undefined && <Link to="/resources/$resourceId/registry" params={{resourceId:resource.id}} className={listLinkClass}>{name(previous)}</Link>}</span>
        </div>;
      })}
    </fieldset>)}
    {inventory.data.length > limit && <Button onClick={() => setLimit(limit + 15)}>Show more</Button>}
    {stale && <Notice tone="warn" action={<Button onClick={() => setSelected([])}>Clear selection</Button>}>Resources changed. Clear the selection and review their current assignments.</Notice>}
    <Button variant="primary" disabled={!canApply} pending={save.isPending} onClick={() => setReview(true)}>Review assignments ({selected.length})</Button>
    <ConfirmDialog open={review} title="Assign registry?" confirmLabel="Assign registry" pending={save.isPending}
      onCancel={() => setReview(false)} onConfirm={() => {if (canApply) save.mutate(selected);}}>
      <p>Private pulls and builds will use {name(target)} on the next deployment. Each assignment saves independently.</p>
      <ul className="mt-3 max-h-64 divide-y divide-line overflow-auto">{selected.map(({resource, previous}) =>
        <li key={resource.id} className="py-2">{resource.project} / {resource.environment || "Project resources"} / {resource.name} from {name(previous)} to {name(target)}</li>
      )}</ul>
      {!canApply && <Notice tone="warn">Cannot apply now. Cancel and review your selection.</Notice>}
    </ConfirmDialog>
    <div aria-live="polite">
      {save.data?.map(({resource, error}) => <p className={error ? "text-bad" : "text-ok"} key={resource.id}>{resource.project} / {resource.name} - {error ?? "Assigned"}</p>)}
    </div>
  </div>;
}
