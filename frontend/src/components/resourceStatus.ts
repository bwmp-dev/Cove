import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { operationsQuery } from "../api/queries";
import type { Operation, WorkloadSummary } from "../api/types";
import { actionLabels, isActive, latestByWorkload } from "../lib/operations";
import type { Tone } from "../lib/nodes";

export type LastOperation = Pick<Operation, "id" | "action" | "state" | "created_at">;

// The summary endpoint includes each resource's latest operation. Older servers omit it, so
// fall back to the shared operations list, as ResourceTable does.
export function useLastOperations(resources: WorkloadSummary[]) {
  const needsHistory = resources.some((resource) => resource.last_operation === undefined);
  const operations = useQuery({ ...operationsQuery, enabled: needsHistory });
  const latest = useMemo(() => latestByWorkload(operations.data ?? []), [operations.data]);
  return {
    operations,
    needsHistory,
    lastOperation: (resource: WorkloadSummary): LastOperation | null => (resource.last_operation === undefined ? latest.get(resource.id) ?? null : resource.last_operation),
  };
}

export function operationLabel(operation: LastOperation, kind: string) {
  if (operation.action === "deploy" && kind === "job") return "Run";
  return actionLabels[operation.action];
}

// One status for a resource in a list: a running or failed operation wins over the deployed state.
export function resourceState(resource: WorkloadSummary, operation: LastOperation | null): { tone: Tone; label: string } {
  if (operation && isActive(operation.state)) {
    return { tone: "info", label: `${operationLabel(operation, resource.kind)} ${operation.state === "queued" ? "queued" : "running"}` };
  }
  if (operation?.state === "failed") return { tone: "bad", label: `${operationLabel(operation, resource.kind)} failed` };
  if (operation?.state === "interrupted") return { tone: "warn", label: `${operationLabel(operation, resource.kind)} interrupted` };
  if (resource.manually_stopped) return { tone: "neutral", label: "Stopped" };
  if (resource.deployed === false || (resource.deployed === undefined && operation?.state !== "succeeded")) return { tone: "neutral", label: "Not deployed" };
  return { tone: "ok", label: "Deployed" };
}

export function needsAttention(state: { tone: Tone }) {
  return state.tone === "bad" || state.tone === "warn";
}
