import { AbsoluteTime } from "../components/RelativeTime";
import { ConfigurationLinks } from "../components/ConfigurationLinks";
import { Button } from "../components/ui";
import { useState } from "react";
import { inputClass } from "../lib/styles";
import { useQuery } from "@tanstack/react-query";
import { request, errorMessage } from "../api/client";
import { Notice, Section } from "../components/ui";
import { useResource } from "./workload-detail";
import { ReleaseComparison } from "../components/ReleaseComparison";
interface Revision { diffs: { field: string; before: string; after: string }[]; id: string; created_at: string; changes: string[]; baseline: boolean }
export function ConfigurationHistory() {
  const resource = useResource();
  const history = useQuery({ queryKey: ["configuration-history", resource.id], queryFn: ({ signal }) => request<Revision[]>("GET", `/api/workloads/${resource.id}/configuration-history`, undefined, signal), refetchInterval: 30_000 });
  const [filter, setFilter] = useState("");
  const revisions = history.data?.filter(item => !filter.trim() || item.changes.some(field => field.toLowerCase().includes(filter.trim().toLowerCase()))) ?? [];
  const days = new Map<string, Revision[]>();
  for (const revision of revisions) {
    const day = new Date(revision.created_at).toLocaleDateString(undefined, { dateStyle: "full" });
    const entries = days.get(day);
    if (entries) entries.push(revision);
    else days.set(day, [revision]);
  }
  return <>
  <Section title="Change history" description="The latest 100 configuration revisions. Changed setting names are shown; secret values are never included. This history does not roll back databases or stored data.">
    {history.isPending && <p>Loading history...</p>}
    {history.error && <Notice title="Could not load history" tone="error">{errorMessage(history.error)}</Notice>}
    {history.data && <>
      <ConfigurationLinks resourceId={resource.id} pages={["preflight", "deployment-safety"]} />
      <input type="search" className={inputClass} aria-label="Filter revisions by setting" placeholder="Filter by changed setting" value={filter} onChange={event => setFilter(event.target.value)} />
      <p role="status" className="mt-2 text-xs text-fg-muted">{revisions.length} of {history.data.length} retained revisions</p>
      {revisions.length === 0 && <p className="py-3 text-[13px] text-fg-muted">{history.data.length ? "No revisions match this setting." : "No configuration revisions retained."}</p>}
      {Array.from(days).map(([day, entries]) => <div key={day} className="grid gap-2 border-b border-line py-4 last:border-0 md:grid-cols-[12rem_1fr]">
        <h3 className="text-[13px] font-semibold">{day}</h3>
        <ol className="min-w-0 divide-y divide-line border-l border-line pl-4">{entries.map((revision) => <li key={revision.id} className="space-y-1 py-3 first:pt-0">
          <RevisionDetails revision={revision} resourceId={resource.id} />
    </li>)}</ol>
      </div>)}
    </>}
  </Section>
  <ReleaseComparison workloadId={resource.id} />
  </>;
}

function RevisionDetails({ revision, resourceId }: { revision: Revision; resourceId: string }) {
  const [formatted, setFormatted] = useState(false);
  const variables = revision.changes.filter(field => field.startsWith("environment."));
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-medium">{revision.baseline ? "Earliest retained configuration" : "Configuration updated"}</p>
      <time className="text-xs text-fg-muted" dateTime={revision.created_at}><AbsoluteTime value={revision.created_at} /></time>
    </div>
    {revision.baseline ? <p className="text-xs text-fg-muted">Comparison starts with this revision.</p> : <>
      <p className="break-all text-xs text-fg-muted">{revision.changes.join(", ") || "No setting values changed."}</p>
      {variables.length > 0 && <p className="text-xs text-fg-muted">Variable values hidden ({variables.length})</p>}
      {revision.diffs.length > 0 && <Button size="sm" variant="ghost" onClick={() => setFormatted(!formatted)}>
        {formatted ? "Back to summary" : "Formatted diff"}
      </Button>}
      {formatted ? revision.diffs.map(diff => <FormattedChange key={diff.field} diff={diff} />) :
        revision.diffs.map(diff => <details key={diff.field} className="text-xs">
          <summary className="cursor-pointer py-1">{diff.field}</summary>
          <div className="grid gap-2 sm:grid-cols-2">
            <div><p className="text-fg-muted">Before</p><pre className="whitespace-pre-wrap break-all">{diff.before || "Not set"}</pre></div>
            <div><p className="text-fg-muted">After</p><pre className="whitespace-pre-wrap break-all">{diff.after || "Not set"}</pre></div>
          </div>
        </details>)}
      <ConfigurationLinks resourceId={resourceId} fields={revision.changes} />
    </>}
  </>;
}

function formattedLines(value: string): string[] {
  if (!value) return [];
  try {
    return JSON.stringify(JSON.parse(value), null, 2).split("\n");
  } catch (error) {
    if (error instanceof SyntaxError) return value.split("\n");
    throw error;
  }
}

function FormattedChange({ diff }: { diff: Revision["diffs"][number] }) {
  const before = formattedLines(diff.before);
  const after = formattedLines(diff.after);
  // A single replacement block bounds the cost even for large route lists.
  const shared = Math.min(before.length, after.length);
  let start = 0;
  while (start < shared && before[start] === after[start]) start++;
  let end = 0;
  while (end < shared - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  const lines = [
    ...before.slice(0, start).map((text, i) => ({ id: `before-${i}`, prefix: " ", text })),
    ...before.slice(start, before.length - end).map((text, i) => ({ id: `before-${start + i}`, prefix: "-", text })),
    ...after.slice(start, after.length - end).map((text, i) => ({ id: `after-${start + i}`, prefix: "+", text })),
    ...after.slice(after.length - end).map((text, i) => ({ id: `after-${after.length - end + i}`, prefix: " ", text })),
  ];
  return (
    <div className="py-2">
      <h4 className="mb-2 font-mono text-xs">{diff.field}</h4>
      <ol className="max-h-96 overflow-auto font-mono text-xs" aria-label={`Changes to ${diff.field}`}>
        {lines.map(({ id, prefix, text }, index) => (
          <li key={id} className={prefix === "+" ? "bg-ok-tint text-ok" : prefix === "-" ? "bg-bad-tint text-bad" : "text-fg-muted"}>
            <span aria-hidden className="inline-block w-10 select-none pr-2 text-right text-fg-subtle">
              {index + 1}
            </span>
            <code className="whitespace-pre-wrap break-all">
              {prefix} {text}
            </code>
          </li>
        ))}
      </ol>
    </div>
  );
}
