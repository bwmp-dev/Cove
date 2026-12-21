import { emptySelection, type ProviderSelection, type ProviderSourceInput } from "../api/git-providers";
import type { Node, Route } from "../api/types";
import { routeProtocolOf } from "./nodes";
import { validateTransports, type TransportRow } from "./route-transports";
import { validateRoutes, validateWorkload, type RouteRow, type WorkloadFormErrors, type WorkloadFormValues } from "./workload-form";

export type ProviderLink = Pick<ProviderSourceInput, "connection_id" | "repository_id" | "automatic" | "reporting">;

function checkTemplateTransports(
  rows: TransportRow[],
  node: Node | undefined,
  httpCount: number,
): { routes?: Route[]; errors: Record<string, string> } {
  if (rows.length === 0) return { routes: [], errors: {} };
  // Without a node the worker's support is unknown; the node error already blocks the request.
  if (!node) return { errors: {} };
  return validateTransports(rows, { routeProtocol: routeProtocolOf(node), listeners: undefined, saved: [], httpCount });
}

export type RepositoryAccess = "url" | "provider";

export interface ProviderState {
  selection: ProviderSelection;
  automatic: boolean;
  reporting: boolean;
}

export const emptyProvider: ProviderState = { selection: emptySelection, automatic: true, reporting: false };

export function isLinked(values: WorkloadFormValues, access: RepositoryAccess) {
  return values.sourceKind === "git" && access === "provider";
}

// A provider connection supplies the credentials, so a token or host key typed before switching is never sent.
export function submittedValues(values: WorkloadFormValues, access: RepositoryAccess): WorkloadFormValues {
  return isLinked(values, access) ? { ...values, token: "", sshHostKey: "" } : values;
}

export function providerLink(values: WorkloadFormValues, access: RepositoryAccess, provider: ProviderState): ProviderLink | undefined {
  const { connectionId, repositoryId } = provider.selection;
  if (!isLinked(values, access) || connectionId === null || repositoryId === null) return undefined;
  return { connection_id: connectionId, repository_id: repositoryId, automatic: provider.automatic, reporting: provider.reporting };
}

// The node is chosen after Configure, so checks that depend on its worker version wait for nodeRouteCheck.
const workerNotChosen = Number.MAX_SAFE_INTEGER;

export type ConfigureErrors = Omit<WorkloadFormErrors, "name" | "nodeId" | "form">;

// The part of whole-form validation that a person fixes on the Configure step. Name and node are chosen later.
export function configureErrors(
  values: WorkloadFormValues,
  routes: RouteRow[],
  access: RepositoryAccess = "url",
  provider: ProviderState = emptyProvider,
): { errors: ConfigureErrors; routeErrors: Record<string, string> } {
  const all = validateWorkload(submittedValues(values, access), "create").errors;
  const { selection } = provider;
  if (isLinked(values, access) && (selection.connectionId === null || selection.repositoryId === null || !selection.branch))
    all.repository = "Select a connection, repository and branch.";
  const errors: WorkloadFormErrors = { ...all };
  delete errors.name;
  delete errors.nodeId;
  delete errors.form;
  return { errors, routeErrors: values.kind === "job" ? {} : validateRoutes(routes, [], [], workerNotChosen).errors };
}

// The routes as configured, before the chosen node's worker is checked; for display only.
export function configuredRoutes(rows: RouteRow[]): Route[] {
  return validateRoutes(rows, [], [], workerNotChosen).routes ?? [];
}

// Checks HTTP routes and template TCP and UDP routes against the worker of the chosen node.
export function nodeRouteCheck(
  rows: RouteRow[],
  transports: TransportRow[],
  node: Node | undefined,
): { routes?: Route[]; errors: Record<string, string> } {
  const http = validateRoutes(rows, [], [], routeProtocolOf(node));
  const transport = checkTemplateTransports(transports, node, rows.length);
  const errors = { ...http.errors, ...transport.errors };
  return http.routes && transport.routes ? { routes: [...http.routes, ...transport.routes], errors } : { errors };
}

export interface PlacementValues {
  name: string;
  placement: string;
  nodeId: string;
}

export type PlacementErrors = Partial<Record<keyof PlacementValues, string>>;

export function validatePlacement(values: PlacementValues): PlacementErrors {
  const errors: PlacementErrors = {};
  const name = values.name.trim();
  if (name === "") errors.name = "Enter a name.";
  else if (name.length > 120) errors.name = "Use at most 120 characters.";
  if (values.placement === "") errors.placement = "Choose a project or environment.";
  if (values.nodeId === "") errors.nodeId = "Choose a ready node.";
  return errors;
}
