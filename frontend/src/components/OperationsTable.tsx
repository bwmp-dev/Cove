import { useMemo, useState } from "react";
import { useMediaQuery } from "./useMediaQuery";
import { Dialog } from "./ConfirmDialog";
import { Button } from "./ui";
import { LogViewer } from "./LogViewer";
import { OperationResultNotice } from "./OperationResultNotice";
import { Link } from "@tanstack/react-router";
import type { Operation, WorkloadSummary } from "../api/types";
import { formatDuration, shortId } from "../lib/format";
import { previousSuccess, actionLabels, durationMs, isActive, workerResult } from "../lib/operations";
import { listLinkClass, tableHeadClass, tableRowClass } from "../lib/styles";
import { RelativeTime } from "./RelativeTime";
import { OperationStateLabel } from "./status";

interface OperationsTableProps {
  operations: Operation[];
  // When provided, a column names each operation's resource and where it runs.
  resources?: WorkloadSummary[];
  caption: string;
  history?: Operation[];
}

function OperationOutput({ operation, history }: { operation: Operation; history: Operation[] }) {
  const previous = previousSuccess(operation, history);
  const [compare, setCompare] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <OperationStateLabel state={operation.state} />
        <RelativeTime value={operation.created_at} />
      </div>
      {operation.reason && <p className="wrap-anywhere">{operation.reason}</p>}
      <OperationResultNotice operation={operation} />
      <LogViewer operationId={operation.id} active={isActive(operation.state)} />
      {previous ? (
        <>
          <Button aria-expanded={compare} onClick={() => setCompare(!compare)}>
            {compare ? "Hide comparison" : "Compare with last success"}
          </Button>
          {compare && (
            <div className="space-y-3 border-t border-line pt-3">
              <Link className={listLinkClass} to="/operations/$operationId" params={{ operationId: previous.id }}>
                Last success · {shortId(previous.id)}
              </Link>
              <RelativeTime value={previous.created_at} />
              <LogViewer operationId={previous.id} active={false} />
            </div>
          )}
        </>
      ) : (
        <p>No earlier successful {actionLabels[operation.action].toLowerCase()} in this history.</p>
      )}
      <div className="flex flex-wrap gap-3">
        <Link to="/operations/$operationId" params={{ operationId: operation.id }} className={listLinkClass}>
          View full operation
        </Link>
        {(operation.state === "failed" || operation.state === "interrupted") && (
          <>
            <Link to="/resources/$resourceId/troubleshooting" params={{ resourceId: operation.workload_id }} className={listLinkClass}>
              Troubleshoot
            </Link>
            <Link to="/resources/$resourceId/logs" params={{ resourceId: operation.workload_id }} className={listLinkClass}>
              Current logs
            </Link>
          </>
        )}
        {(operation.action === "backup" || operation.action === "restore" || operation.action === "drill") && (
          <Link to="/resources/$resourceId/backups" params={{ resourceId: operation.workload_id }} className={listLinkClass}>
            Backups
          </Link>
        )}
      </div>
    </div>
  );
}

function InspectOperation({ operation, history, close }: { operation: Operation; history: Operation[]; close: () => void }) {
  return (
    <Dialog drawer open title={`${actionLabels[operation.action]} / ${shortId(operation.id)}`} onClose={close}>
      <OperationOutput operation={operation} history={history} />
    </Dialog>
  );
}

export function OperationHistory({ history }: { history: Operation[] }) {
  const wide = useMediaQuery("(min-width: 64rem)");
  const [selected, setSelected] = useState("");
  const [filter, setFilter] = useState<"all" | "problems" | "active">("all");
  const rows = history.filter(
    (op) => filter === "all" || (filter === "active" ? isActive(op.state) : op.state === "interrupted" || op.state === "failed"),
  );
  const current = rows.find((op) => op.id === selected) ?? (wide ? rows[0] : undefined);
  return (
    <div className="grid lg:grid-cols-[19rem_minmax(0,1fr)]">
      <div className="min-w-0 lg:border-r lg:border-line">
        <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
          {(["all", "problems", "active"] as const).map((id) => (
            <Button
              key={id}
              size="sm"
              variant={filter === id ? "secondary" : "ghost"}
              aria-pressed={filter === id}
              onClick={() => {
                setFilter(id);
                setSelected("");
              }}
            >
              {{ all: "All", problems: "Needs attention", active: "Active" }[id]}
            </Button>
          ))}
        </div>
        <ul className="divide-y divide-line lg:max-h-[65dvh] lg:overflow-y-auto">
          {rows.map((op) => (
            <li key={op.id}>
              <button
                type="button"
                className="w-full space-y-1 px-4 py-3 text-left text-[13px] hover:bg-hover focus-visible:-outline-offset-2 aria-pressed:bg-raised"
                aria-pressed={current?.id === op.id}
                onClick={() => setSelected(op.id)}
              >
                <span className="flex flex-wrap items-center justify-between gap-2 font-medium">
                  {actionLabels[op.action]}
                  <OperationStateLabel state={op.state} />
                </span>
                <span className="flex justify-between gap-3 text-xs text-fg-muted">
                  <span className="font-mono">{shortId(op.id)}</span>
                  <RelativeTime value={op.created_at} />
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!rows.length && <p className="p-4 text-[13px] text-fg-muted">No operations match this filter.</p>}
      </div>
      {current &&
        (wide ? (
          <div className="min-w-0 space-y-3 p-4 text-[13px]">
            <h3 className="font-medium">
              {actionLabels[current.action]} / {shortId(current.id)}
            </h3>
            <OperationOutput key={current.id} operation={current} history={history} />
          </div>
        ) : (
          <InspectOperation key={current.id} operation={current} history={history} close={() => setSelected("")} />
        ))}
    </div>
  );
}

function OperationResource({ resource }: { resource: WorkloadSummary | undefined }) {
  if (!resource) return <span className="text-fg-subtle">Unknown resource</span>;
  const placement = [resource.project, resource.environment].filter(Boolean).join(" / ");
  return (
    <>
      <p className="text-fg">{resource.name}</p>
      {placement && <p className="text-xs">{placement}</p>}
    </>
  );
}

export function OperationsTable({ operations, resources, caption, history = operations }: OperationsTableProps) {
  const [selected, setSelected] = useState("");
  const inspecting = operations.find((op) => op.id === selected);
  const showWorkload = resources !== undefined;
  const byId = useMemo(() => new Map(resources?.map((resource) => [resource.id, resource])), [resources]);
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className={tableHeadClass}>
              <th scope="col" className="py-2 pr-4 pl-4 font-medium">
                Operation
              </th>
              {showWorkload && (
                <th scope="col" className="hidden py-2 pr-4 font-medium md:table-cell">
                  Resource
                </th>
              )}
              <th scope="col" className="py-2 pr-4 font-medium">
                Status
              </th>
              <th scope="col" className="hidden py-2 pr-4 font-medium lg:table-cell">
                Revision
              </th>
              <th scope="col" className="hidden py-2 pr-4 text-right font-medium sm:table-cell">
                Duration
              </th>
              <th scope="col" className="hidden py-2 pr-4 text-right font-medium sm:table-cell">
                Created
              </th>
            </tr>
          </thead>
          <tbody>
            {operations.map((operation) => {
              const duration = durationMs(operation);
              const resource = byId.get(operation.workload_id);
              const revision = workerResult(operation)?.revision;
              return (
                <tr key={operation.id} className={tableRowClass}>
                  <td className="py-2.5 pr-4 pl-4">
                    <Link to="/operations/$operationId" params={{ operationId: operation.id }} className={listLinkClass}>
                      {actionLabels[operation.action] ?? operation.action}
                    </Link>
                    <span className="ml-2 font-mono text-xs text-fg-subtle">{shortId(operation.id)}</span>
                    {showWorkload && <div className="mt-0.5 wrap-anywhere text-xs text-fg-muted md:hidden"><OperationResource resource={resource} /></div>}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="max-sm:-ml-2 max-sm:flex sm:ml-2"
                      aria-label={`Inspect ${shortId(operation.id)}`}
                      onClick={() => setSelected(operation.id)}
                    >
                      Inspect
                    </Button>
                    {operation.reason && (
                      <div className="mt-0.5 line-clamp-2 max-w-prose text-xs break-words text-fg-muted" title={operation.reason}>
                        Reason: {operation.reason}
                      </div>
                    )}
                  </td>
                  {showWorkload && (
                    <td className="hidden min-w-44 py-2.5 pr-4 text-[13px] wrap-anywhere text-fg-muted md:table-cell">
                      <OperationResource resource={resource} />
                    </td>
                  )}
                  <td className="py-2.5 pr-4">
                    <OperationStateLabel state={operation.state} />
                    <RelativeTime value={operation.created_at} className="mt-1 block text-xs text-fg-muted sm:hidden" />
                  </td>
                  <td className="hidden py-2.5 pr-4 font-mono text-xs text-fg-muted lg:table-cell">
                    {revision ? <span title={revision}>{revision.slice(0, 7)}</span> : <span className="font-sans text-fg-subtle">None</span>}
                  </td>
                  <td className="hidden py-2.5 pr-4 text-right text-[13px] whitespace-nowrap text-fg-muted tabular-nums sm:table-cell">
                    {duration !== null ? (
                      formatDuration(duration)
                    ) : (
                      <span className="text-fg-subtle">
                        {operation.state === "queued" ? "Waiting to start" : isActive(operation.state) ? "In progress" : "Unknown"}
                      </span>
                    )}
                  </td>
                  <td className="hidden py-2.5 pr-4 text-right text-[13px] whitespace-nowrap text-fg-muted tabular-nums sm:table-cell">
                    <RelativeTime value={operation.created_at} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {inspecting && <InspectOperation key={inspecting.id} operation={inspecting} history={history} close={() => setSelected("")} />}
    </>
  );
}
