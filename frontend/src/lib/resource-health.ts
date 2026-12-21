import type { WorkloadSummary } from "../api/types";
import { isActive } from "./operations";

export const healthStatuses = [
  { id: "deployed", label: "Deployed", tone: "ok", bar: "bg-ok" },
  { id: "active", label: "In progress", tone: "info", bar: "bg-info" },
  { id: "failed", label: "Failed", tone: "bad", bar: "bg-bad" },
  { id: "interrupted", label: "Interrupted", tone: "warn", bar: "bg-warn" },
  { id: "stopped", label: "Stopped", tone: "neutral", bar: "bg-fg-subtle" },
  { id: "undeployed", label: "Not deployed", tone: "neutral", bar: "bg-line-input" },
] as const;

export type HealthStatus = (typeof healthStatuses)[number]["id"];

export function resourceHealth(resource: WorkloadSummary): HealthStatus {
  const state = resource.last_operation?.state;
  if (state && isActive(state)) return "active";
  if (state === "failed" || state === "interrupted") return state;
  if (resource.manually_stopped) return "stopped";
  return resource.deployed ? "deployed" : "undeployed";
}

export function parseResourceSearch(search: Record<string, unknown>): { health?: string } {
  if (typeof search.health !== "string") return {};
  const values = search.health.split(",");
  const health = healthStatuses.filter(({ id }) => values.includes(id)).map(({ id }) => id);
  return health.length ? { health: health.join(",") } : {};
}
