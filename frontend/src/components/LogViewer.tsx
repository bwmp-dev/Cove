import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage, isStatus } from "../api/client";
import { operationLogsQuery } from "../api/queries";
import type { OperationLogs } from "../api/types";
import { inputClass } from "../lib/styles";
import { Select } from "./Select";
import { CopyButton } from "./CopyButton";
import { Button, Notice, Spinner } from "./ui";

interface LogPanelProps<TKey extends readonly unknown[]> {
  options: UseQueryOptions<OperationLogs, Error, OperationLogs, TKey>;
  label: string;
  description: string;
  emptyText: string;
  containerLogs?: boolean;
}

export function LogPanel<TKey extends readonly unknown[]>({ options, label, description, emptyText, containerLogs = false }: LogPanelProps<TKey>) {
  const [snapshot, setSnapshot] = useState<string>();
  const paused = snapshot !== undefined;
  const [timeline, setTimeline] = useState(false);
  const [wrap, setWrap] = useState(true);
  const logs = useQuery({ ...options, enabled: paused ? false : options.enabled });
  const raw = snapshot ?? logs.data?.logs ?? "";
  const filter = useLogFilter(raw, containerLogs);
  const { text, container, query } = filter;

  const failed = !paused && logs.isError;

  return (
    <div className="space-y-3">
      <LogActions paused={paused} description={description} fetching={logs.isFetching} canPause={Boolean(options.refetchInterval)}
        raw={raw} onPause={setSnapshot} wrap={wrap} onWrap={setWrap} copyText={failed ? "" : text} onRefresh={() => void logs.refetch()} />

      {(raw || query || container) && (
        <LogFilters filter={filter} label={label} timeline={timeline} setTimeline={setTimeline} />
      )}
      {failed && <LogError error={logs.error} />}
      {logs.data?.error && !failed && (
        <Notice tone="warn" title="The worker could not read the logs">
          {logs.data.error}
        </Notice>
      )}

      {logs.isPending ? (
        <div role="status" className="flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-6 text-[13px] text-fg-muted">
          <Spinner /> Loading logs
        </div>
      ) : (
        !failed && (
          <LogOutput label={label} emptyText={emptyText} raw={raw} wrap={wrap} timeline={timeline} filter={filter} />
        )
      )}
    </div>
  );
}

export function LogViewer({ operationId, active }: { operationId: string; active: boolean }) {
  return (
    <LogPanel
      options={operationLogsQuery(operationId, active)}
      label="Operation logs"
      description={active ? "Refreshing while the operation is active." : "Trailing output retained by the worker."}
      emptyText={active ? "No output yet." : "No output was recorded."}
    />
  );
}

function useLogFilter(raw: string, containerLogs: boolean) {
  const [query, setQuery] = useState("");
  const [context, setContext] = useState(false);
  const [container, setContainer] = useState("");
  const lines = useMemo(
    () =>
      raw.split("\n").map((line, index) => ({
        lineNumber: index + 1,
        line,
        source: containerLogs ? /^([a-zA-Z0-9_.-]+)\s+\|/.exec(line)?.[1] : undefined,
        minute: containerLogs ? /^(?:[a-zA-Z0-9_.-]+\s+\|\s*)?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}):\d{2}(?:\.\d+)?Z\s/.exec(line)?.[1] : undefined,
      })),
    [raw, containerLogs],
  );
  const sources = [...new Set(lines.flatMap(({ source }) => (source ? [source] : [])))];
  const scoped = lines.filter((row) => !container || container === row.source);
  const needle = query.trim().toLowerCase();
  const matches = scoped.map(({ line }) => !needle || line.toLowerCase().includes(needle));
  const visible = scoped.filter((_, i) => matches[i] || (context && (matches[i - 1] || matches[i + 1])));
  const text = visible.map((row) => row.line).join("\n");
  return { sources, container, setContainer, query, setQuery, context, setContext, matches, visible, text, needle, hasTime: lines.some((row) => row.minute) };
}

function LogFilters({
  filter,
  label,
  timeline,
  setTimeline,
}: {
  filter: ReturnType<typeof useLogFilter>;
  label: string;
  timeline: boolean;
  setTimeline: (value: boolean) => void;
}) {
  const { sources, container, setContainer, query, setQuery, context, setContext, matches, needle, hasTime } = filter;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {sources.length > 0 && sources.length <= 4 && (!container || sources.includes(container)) ? (
        <div role="group" aria-label="Filter container" className="flex min-w-0 flex-wrap gap-1">
          {["", ...sources].map((name) => (
            <Button
              key={name}
              size="sm"
              variant={name === container ? "secondary" : "ghost"}
              className="max-w-full"
              aria-pressed={name === container}
              onClick={() => setContainer(name)}
            >
              <span className="truncate">{name || "All containers"}</span>
            </Button>
          ))}
        </div>
      ) : (
        (sources.length > 0 || container) && (
          <Select aria-label="Filter container" value={container} onChange={(event) => setContainer(event.target.value)}>
            <option value="">All containers</option>
            {sources.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
            {container && !sources.includes(container) && <option value={container}>{container} (no lines)</option>}
          </Select>
        )
      )}
      {(timeline || hasTime) && (
        <Button size="sm" aria-pressed={timeline} onClick={() => setTimeline(!timeline)}>
          Timeline
        </Button>
      )}
      <input
        type="search"
        className={inputClass + " flex-1 basis-36"}
        aria-label={`Search ${label}`}
        placeholder="Filter lines"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {needle && (
        <>
          <span role="status" className="text-xs text-fg-muted">
            {matches.filter(Boolean).length} matches
          </span>
          <Button size="sm" aria-pressed={context} onClick={() => setContext(!context)}>
            {context ? "Hide context" : "Show context"}
          </Button>
        </>
      )}
    </div>
  );
}

function LogOutput({
  label,
  emptyText,
  raw,
  wrap,
  timeline,
  filter,
}: {
  label: string;
  emptyText: string;
  raw: string;
  wrap: boolean;
  timeline: boolean;
  filter: ReturnType<typeof useLogFilter>;
}) {
  const { text, visible, needle, container } = filter;
  const ref = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  useEffect(() => {
    const element = ref.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [text, timeline, wrap]);
  return (
    <pre
      ref={ref}
      role="region"
      tabIndex={0}
      aria-label={label}
      onScroll={(event) => {
        const element = event.currentTarget;
        following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
      }}
      className={`max-h-[32rem] min-h-48 overflow-auto rounded-lg border border-line-strong bg-canvas p-3 font-mono text-xs leading-relaxed text-fg ${wrap ? "wrap-anywhere whitespace-pre-wrap" : "whitespace-pre"}`}
    >
      {timeline && text
        ? visible.map(({ line, minute, lineNumber }, i) => (
            <span key={lineNumber}>
              {minute && minute !== visible[i - 1]?.minute && (
                <time dateTime={minute + "Z"} className="sticky top-0 block border-b border-line bg-canvas py-1 font-semibold text-fg-muted">
                  {minute.replace("T", " ")} UTC
                </time>
              )}
              {line}
              {"\n"}
            </span>
          ))
        : text || <span className="text-fg-subtle">{raw && (needle || container) ? "No matching lines." : emptyText}</span>}
    </pre>
  );
}

function LogActions({
  paused,
  description,
  fetching,
  canPause,
  raw,
  onPause,
  wrap,
  onWrap,
  copyText,
  onRefresh,
}: {
  paused: boolean;
  description: string;
  fetching: boolean;
  canPause: boolean;
  raw: string;
  onPause: (value: string | undefined) => void;
  wrap: boolean;
  onWrap: (wrap: boolean) => void;
  copyText: string;
  onRefresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-2 text-xs text-fg-muted">
        {paused ? "Automatic refresh paused." : description}
        {fetching && <Spinner className="size-3 text-fg-subtle" />}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {canPause && (
          <Button size="sm" variant="ghost" aria-pressed={paused} disabled={!paused && !raw} onClick={() => onPause(paused ? undefined : raw)}>
            {paused ? "Resume" : "Pause"}
          </Button>
        )}
        <Button size="sm" variant="ghost" aria-pressed={wrap} onClick={() => onWrap(!wrap)}>
          Wrap
        </Button>
        {copyText && <CopyButton text={copyText} label="Copy logs" variant="ghost" size="sm" />}
        <Button size="sm" variant="ghost" onClick={onRefresh} disabled={fetching || paused}>
          <RotateCw aria-hidden className="size-3.5" />
          Refresh
        </Button>
      </div>
    </div>
  );
}

function LogError({ error }: { error: Error }) {
  const workerUnavailable = isStatus(error, 502);
  return (
    <Notice tone={workerUnavailable ? "warn" : "error"} title={workerUnavailable ? "Worker unavailable" : "Could not load logs"}>
      {workerUnavailable
        ? "The main node could not reach the worker. Logs stay on the worker and can be read once it is reachable again."
        : errorMessage(error)}
    </Notice>
  );
}
