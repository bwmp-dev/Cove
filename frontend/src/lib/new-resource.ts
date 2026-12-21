import { parse } from "yaml";
import type { TemplateMinimum } from "../api/templates";
import { formatBytes } from "./format";

export const wizardSteps = ["Choose", "Configure", "Place", "Review"] as const;
export type WizardStep = 0 | 1 | 2 | 3;

export type ResourcePath = "template" | "database" | "custom";

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function keyCount(value: unknown) {
  return value && typeof value === "object" ? Object.keys(value).length : 0;
}

export function composeLines(compose: string) {
  return compose.replace(/\n$/, "").split("\n");
}

// A short description of a Compose file for the review step, such as "20 lines · 1 service · 1 volume".
export function composeSummary(compose: string) {
  const parts = [plural(composeLines(compose).length, "line")];
  let document: unknown;
  try {
    document = parse(compose);
  } catch {
    // The server validates the file when it is saved; an unparsable file is summarised by its length only.
    return parts.join(" · ");
  }
  if (document && typeof document === "object") {
    const { services, volumes } = document as { services?: unknown; volumes?: unknown };
    if (keyCount(services) > 0) parts.push(plural(keyCount(services), "service"));
    if (keyCount(volumes) > 0) parts.push(plural(keyCount(volumes), "volume"));
  }
  return parts.join(" · ");
}

export function minimumText(minimum: Partial<TemplateMinimum> | undefined) {
  const parts: string[] = [];
  if (minimum?.cpus) parts.push(`${minimum.cpus} CPU`);
  if (minimum?.memory_mb) parts.push(`${formatBytes(minimum.memory_mb * 1024 * 1024)} memory`);
  if (minimum?.disk_mb) parts.push(`${formatBytes(minimum.disk_mb * 1024 * 1024)} disk`);
  return parts.join(" · ");
}
