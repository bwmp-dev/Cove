import { useMutation, useQueryClient } from "@tanstack/react-query";
import { request } from "./client";
import { rememberTeam } from "../lib/team";
import { keys } from "./queries";
import { acceptsReason, withReason } from "../lib/operations";
import type { AutoscalePolicy, AutoscaleState, Enrollment, IdlePolicy, NodeInput, OperationRequest, QueuedOperation, RestartPolicy, Route, RoutesUpdate, VerifyResult, WorkloadInput } from "./types";

// Mutations carrying credentials (passwords, setup commands, secrets) use gcTime 0 so
// their variables and results leave the in-memory mutation cache once the form unmounts.
const transient = { gcTime: 0 } as const;

export function useLogin() {
  const client = useQueryClient();
  return useMutation({
    ...transient,
    // A second_factor_required response carries a session that only proves the password; the dashboard stays closed until the challenge passes.
    mutationFn: (input: { email?: string; password: string; break_glass?: boolean }) => request<{ user: string; second_factor_required: boolean }>("POST", "/auth/login", input),
    // The session (teams, permissions) is reloaded in full rather than taken from the login response, starting from the account's default team.
    onSuccess: () => {
      rememberTeam(null);
      client.clear();
    },
  });
}

export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => request<{ ok: boolean }>("POST", "/auth/logout"),
    onSuccess: () => {
      rememberTeam(null);
      void client.cancelQueries();
      client.clear();
      client.setQueryData(keys.session, null);
    },
  });
}

export function useCreateNode() {
  const client = useQueryClient();
  return useMutation({
    ...transient,
    mutationFn: (input: NodeInput) => request<Enrollment>("POST", "/api/nodes", input),
    onSettled: () => client.invalidateQueries({ queryKey: keys.nodes }),
  });
}

export function useRenewEnrollment(nodeId: string) {
  const client = useQueryClient();
  return useMutation({
    ...transient,
    mutationFn: () => request<Enrollment>("POST", `/api/nodes/${encodeURIComponent(nodeId)}/enrollment`),
    onSettled: () => client.invalidateQueries({ queryKey: keys.nodes }),
  });
}

export function useUpdateNode(nodeId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: NodeInput) => request<{ id: string }>("PUT", `/api/nodes/${encodeURIComponent(nodeId)}`, input),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: keys.nodes }), client.invalidateQueries({ queryKey: keys.workloads })]),
  });
}

export function useEnableLocalNode() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => request<{ id: string; state: string }>("POST", "/api/nodes/local"),
    onSettled: () => client.invalidateQueries({ queryKey: keys.nodes }),
  });
}

export function useVerifyNode() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (nodeId: string) => request<VerifyResult>("POST", `/api/nodes/${encodeURIComponent(nodeId)}/verify`),
    onSettled: () => client.invalidateQueries({ queryKey: keys.nodes }),
  });
}

// The input can carry routes with typed header values and forward-auth URLs, and a source access token. Mutation
// variables stay in the cache after a failure, so the mutation takes none: mutationFn reads the input from the caller when it runs.
export function useCreateWorkload(input: () => WorkloadInput) {
  const client = useQueryClient();
  return useMutation({
    ...transient,
    mutationFn: () => request<{ id: string }>("POST", "/api/workloads", input()),
    onSettled: () => client.invalidateQueries({ queryKey: keys.workloads }),
  });
}

export function useUpdateWorkload(workloadId: string) {
  const client = useQueryClient();
  return useMutation({
    ...transient,
    mutationFn: (input: WorkloadInput) => request<{ id: string }>("PUT", `/api/workloads/${encodeURIComponent(workloadId)}`, input),
    onSettled: () => client.invalidateQueries({ queryKey: keys.workloads }),
  });
}

// Routes can carry typed header values and forward-auth URLs. Mutation variables stay in the cache after a failure, so
// the mutation takes none: mutationFn reads the routes from the caller when it runs.
export function useUpdateRoutes(workloadId: string, routes: () => Route[]) {
  const client = useQueryClient();
  return useMutation({
    ...transient,
    mutationFn: () => request<RoutesUpdate>("PUT", `/api/workloads/${encodeURIComponent(workloadId)}/routes`, { routes: routes() }),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.operations }),
      client.invalidateQueries({ queryKey: keys.workload(workloadId) }),
      client.invalidateQueries({ queryKey: keys.workloads, exact: true }),
    ]),
  });
}

export function useQueueOperation(workloadId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ reason = "", ...input }: OperationRequest) =>
      request<QueuedOperation>("POST", `/api/workloads/${encodeURIComponent(workloadId)}/operations`, acceptsReason(input.action) ? withReason(input, reason) : input),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.operations }),
      client.invalidateQueries({ queryKey: keys.workload(workloadId) }),
      client.invalidateQueries({ queryKey: keys.workloads, exact: true }),
    ]),
  });
}

// Turning the policy off cancels queued automatic restarts, so operations are refreshed as well.
export function useUpdateRestartPolicy(workloadId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => request<RestartPolicy>("PUT", `/api/workloads/${encodeURIComponent(workloadId)}/restart-policy`, { enabled }),
    onSuccess: (policy) => client.setQueryData(keys.restartPolicy(workloadId), policy),
    onError: () => client.invalidateQueries({ queryKey: keys.restartPolicy(workloadId) }),
    onSettled: () => client.invalidateQueries({ queryKey: keys.operations }),
  });
}

// The worker applies the policy in an operation; the saved policy is refreshed once that operation succeeds.
export function useUpdateIdlePolicy(workloadId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (policy: IdlePolicy) => request<QueuedOperation>("PUT", `/api/workloads/${encodeURIComponent(workloadId)}/idle-policy`, policy),
    onSettled: () => client.invalidateQueries({ queryKey: keys.operations }),
  });
}

// Saved immediately without an operation; the response is the new saved state.
export function useUpdateAutoscalePolicy(workloadId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (policy: AutoscalePolicy) => request<AutoscaleState>("PUT", `/api/workloads/${encodeURIComponent(workloadId)}/autoscale-policy`, policy),
    onSuccess: (state) => client.setQueryData(keys.autoscalePolicy(workloadId), state),
  });
}

export function useCancelOperation(operationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => request<{ status: string }>("POST", `/api/operations/${encodeURIComponent(operationId)}/cancel`),
    onSettled: () => client.invalidateQueries({ queryKey: keys.operations }),
  });
}

export function useRollback(workloadId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ release, reason = "" }: { release: string; reason?: string }) => request<QueuedOperation>("POST", `/api/workloads/${encodeURIComponent(workloadId)}/operations`, withReason({ action: "rollback", release }, reason)),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.operations }),
      client.invalidateQueries({ queryKey: keys.workload(workloadId) }),
      client.invalidateQueries({ queryKey: keys.workloads, exact: true }),
    ]),
  });
}

export interface PortBindingRewrite {
  compose: string;
  changed: number;
  revision: string;
  saved: boolean;
}

// Previews with confirm false; saving needs confirm true and the revision the preview returned.
export function useEmergencyOverride(operationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => request<unknown>("POST", `/api/operations/${encodeURIComponent(operationId)}/emergency-override`, { reason: reason.trim() }),
    onSettled: () => client.invalidateQueries({ queryKey: keys.operations }),
  });
}

export function usePortBindings(workloadId: string) {
  const client = useQueryClient();
  return useMutation({
    ...transient,
    mutationFn: (input: { address: string; confirm: boolean; revision?: string }) => request<PortBindingRewrite>("POST", `/api/workloads/${encodeURIComponent(workloadId)}/port-bindings`, input),
    onSuccess: (result) => {
      if (result.saved) void client.invalidateQueries({ queryKey: keys.workload(workloadId) });
    },
  });
}

export function useUpdateWorkloadOwner(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (userID: string) => request<{ ok: boolean }>("PUT", `/api/workloads/${encodeURIComponent(id)}/owner`, { user_id: userID }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.workloadOwner(id) }),
  });
}
