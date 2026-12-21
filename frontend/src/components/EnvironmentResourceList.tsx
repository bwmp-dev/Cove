import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Network, Waypoints, X } from "lucide-react";
import { Fragment, useId, useState } from "react";
import { workloadOperationsQuery } from "../api/queries";
import type { WorkloadSummary } from "../api/types";
import { connectionStates, endpointLabel, type PrivateConnection } from "../lib/connections";
import { countLabel } from "../lib/hierarchy";
import { resourceTypeLabel, stateLabels } from "../lib/operations";
import { buttonClass, listLinkClass, tableHeadClass, tableRowClass } from "../lib/styles";
import { FilterSelect, FilterToolbar, NoMatches } from "./FilterToolbar";
import { RelativeTime } from "./RelativeTime";
import { ResourceIcon } from "./ResourceIcon";
import { needsAttention, operationLabel, resourceState, useLastOperations, type LastOperation } from "./resourceStatus";
import { StatusDot, StatusLabel } from "./status";
import { Button, QueryError } from "./ui";
import { useMediaQuery } from "./useMediaQuery";

export interface ListConnections {
  connections: PrivateConnection[];
  // Shared networks by name with the ids of their members.
  networks: { name: string; members: string[] }[];
}

// The environment's resource list: filters, each resource's node, status, outgoing private connections
// and last operation, and an inspector for the selected row. The inspector sits beside the table from
// lg and opens under the row below that.
export function EnvironmentResourceList({ resources, caption, scope, links, onShowGraph }: {
  resources: WorkloadSummary[];
  caption: string;
  // Where the resources run, for the inspector subtitle: an environment name or "Project resource".
  scope: string;
  links: ListConnections | null;
  onShowGraph?: () => void;
}) {
  const id = useId();
  const wide = useMediaQuery("(min-width: 1024px)");
  const [search, setSearch] = useState("");
  const [node, setNode] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { operations, needsHistory, lastOperation } = useLastOperations(resources);
  const nodes = [...new Map(resources.map((resource) => [resource.node_id, resource.node])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const term = search.trim().toLowerCase();
  const shown = resources.filter((resource) => (!node || resource.node_id === node) && (!term || resource.name.toLowerCase().includes(term)));
  const failing = resources.filter((resource) => needsAttention(resourceState(resource, lastOperation(resource)))).length;
  const selected = resources.find((resource) => resource.id === selectedId) ?? null;
  const reset = () => {
    setSearch("");
    setNode("");
  };
  const inspector = (resource: WorkloadSummary) => (
    <ResourceInspector resource={resource} scope={scope} operation={lastOperation(resource)} links={links} onClose={() => setSelectedId(null)} onShowGraph={onShowGraph} />
  );

  return (
    <div className={selected && wide ? "grid grid-cols-[minmax(0,1fr)_22rem]" : undefined}>
      <div className="min-w-0">
        {resources.length > 1 && (
          <FilterToolbar
            label={`Filter ${caption}`}
            search={search}
            onSearch={setSearch}
            searchPlaceholder="Filter resources"
            active={search !== "" || node !== ""}
            onReset={reset}
            summary={shown.length === resources.length ? `${countLabel(resources.length, "resource")}${failing > 0 ? ` · ${failing} need attention` : ""}` : `${shown.length} of ${countLabel(resources.length, "resource")}`}
          >
            {nodes.length > 1 && (
              <FilterSelect id={`${id}-node`} label="Node" value={node} onChange={setNode}>
                <option value="">All nodes ({resources.length})</option>
                {nodes.map(([nodeId, name]) => (
                  <option key={nodeId} value={nodeId}>
                    {name} ({resources.filter((resource) => resource.node_id === nodeId).length})
                  </option>
                ))}
              </FilterSelect>
            )}
          </FilterToolbar>
        )}
        {needsHistory && operations.isError && (
          <div className="border-b border-line p-3">
            <QueryError what="recent operations" error={operations.error} onRetry={() => void operations.refetch()} retrying={operations.isFetching} />
          </div>
        )}
        {shown.length === 0 ? (
          <NoMatches what="resources" onReset={reset} />
        ) : (
          <table className="w-full table-fixed text-left text-[13px]">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr className={tableHeadClass}>
                <th scope="col" className="pl-4">Resource</th>
                <th scope="col" className="hidden w-36 md:table-cell">Node</th>
                <th scope="col" className="w-36">Status</th>
                <th scope="col" className={`hidden w-56 ${selected && wide ? "" : "xl:table-cell"}`}>Private connections</th>
                <th scope="col" className="hidden w-36 sm:table-cell">Last operation</th>
                <th scope="col" className="w-12 pr-2">
                  <span className="sr-only">Inspect</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((resource) => {
                const operation = lastOperation(resource);
                const state = resourceState(resource, operation);
                const neighbours = resources.filter((other) => other.node_id === resource.node_id && other.id !== resource.id);
                const outgoing = links?.connections.filter((connection) => connection.source.id === resource.id) ?? [];
                const open = selected?.id === resource.id;
                return (
                  <Fragment key={resource.id}>
                    <tr className={`${tableRowClass} align-top ${open ? "bg-raised" : ""}`}>
                      <td className="py-2.5 pr-3 pl-4">
                        <div className="flex min-w-0 items-center gap-2">
                          <ResourceIcon kind={resource.kind} className="size-3.5 shrink-0 text-fg-subtle" />
                          <Link to="/resources/$resourceId" params={{ resourceId: resource.id }} className={`${listLinkClass} truncate`} title={resource.name}>
                            {resource.name}
                          </Link>
                        </div>
                        <p className="mt-0.5 pl-5.5 text-xs text-fg-muted">
                          {resourceTypeLabel(resource.kind)}
                          <span className="md:hidden"> · {resource.node}</span>
                        </p>
                      </td>
                      <td className="hidden py-2.5 pr-3 md:table-cell">
                        <span className="block truncate text-fg-muted" title={resource.node}>{resource.node}</span>
                        <span className="block truncate text-xs text-fg-subtle">{neighbours.length === 0 ? "Only resource here" : `With ${neighbours.map((other) => other.name).join(", ")}`}</span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusLabel tone={state.tone} label={state.label} pulse={state.tone === "info"} />
                      </td>
                      <td className={`hidden py-2.5 pr-3 ${selected && wide ? "" : "xl:table-cell"}`}>
                        {links === null ? null : outgoing.length === 0 ? (
                          <span className="text-xs text-fg-subtle">None</span>
                        ) : (
                          <ul className="space-y-0.5 text-xs">
                            {outgoing.map((connection) => (
                              <li key={connection.id} className="flex min-w-0 items-center gap-1.5">
                                <StatusDot tone={connectionStates[connection.state].tone} />
                                <span className="truncate text-fg" title={`${endpointLabel(connection.target)} port ${connection.port}, ${connectionStates[connection.state].label}`}>
                                  {endpointLabel(connection.target)} <span className="font-mono text-fg-muted">:{connection.port}</span>
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="hidden py-2.5 pr-3 text-xs text-fg-muted sm:table-cell">
                        {operation ? (
                          <>
                            <span className="block text-fg">{operationLabel(operation, resource.kind)}</span>
                            <RelativeTime value={operation.created_at} />
                          </>
                        ) : (
                          "None yet"
                        )}
                      </td>
                      <td className="py-1.5 pr-2 text-right">
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={`Inspect ${resource.name}`}
                          title={`Inspect ${resource.name}`}
                          onClick={() => setSelectedId(open ? null : resource.id)}
                          className="inline-flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg pointer-coarse:size-10"
                        >
                          <ChevronDown aria-hidden className={`size-3.5 transition-transform ${open ? (wide ? "-rotate-90" : "rotate-180") : ""}`} />
                        </button>
                      </td>
                    </tr>
                    {open && !wide && (
                      <tr className="border-b border-line">
                        <td colSpan={6} className="bg-panel p-0">
                          {inspector(resource)}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {selected && wide && (
        <aside aria-label={`${selected.name} details`} className="border-l border-line">
          <div className="sticky top-0">{inspector(selected)}</div>
        </aside>
      )}
    </div>
  );
}

function ResourceInspector({ resource, scope, operation, links, onClose, onShowGraph }: {
  resource: WorkloadSummary;
  scope: string;
  operation: LastOperation | null;
  links: ListConnections | null;
  onClose: () => void;
  onShowGraph?: () => void;
}) {
  const state = resourceState(resource, operation);
  const outgoing = links?.connections.filter((connection) => connection.source.id === resource.id) ?? [];
  const incoming = links?.connections.filter((connection) => connection.target.id === resource.id) ?? [];
  const networks = links?.networks.filter((network) => network.members.includes(resource.id)) ?? [];
  return (
    <div className="space-y-4 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold break-words text-fg">{resource.name}</h3>
          <p className="text-xs text-fg-muted">
            {resourceTypeLabel(resource.kind)} · {scope} · {resource.node}
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose} aria-label={`Close ${resource.name} details`} title="Close inspector">
          <X aria-hidden className="size-3.5" />
        </Button>
      </div>
      <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
        <dt className="text-fg-subtle">Status</dt>
        <dd>
          <StatusLabel tone={state.tone} label={state.label} pulse={state.tone === "info"} />
        </dd>
        <dt className="text-fg-subtle">Node</dt>
        <dd className="break-words text-fg-muted">{resource.node}</dd>
        <dt className="text-fg-subtle">Last operation</dt>
        <dd className="text-fg-muted">
          {operation ? (
            <Link to="/operations/$operationId" params={{ operationId: operation.id }} className={listLinkClass}>
              {operationLabel(operation, resource.kind)} {stateLabels[operation.state].toLowerCase()} <RelativeTime value={operation.created_at} className="font-normal text-fg-muted" />
            </Link>
          ) : (
            "None yet"
          )}
        </dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Link to="/resources/$resourceId" params={{ resourceId: resource.id }} className={buttonClass("secondary", "", "sm")}>
          Open resource
        </Link>
        <Link to="/resources/$resourceId/logs" params={{ resourceId: resource.id }} className={buttonClass("ghost", "", "sm")}>
          Logs
        </Link>
      </div>
      {links && (
        <>
          <Dependencies title="Depends on" description={`${resource.name} connects to these`} connections={outgoing} other="target" empty="No outgoing private connections." />
          <Dependencies title="Used by" description={`These connect to ${resource.name}`} connections={incoming} other="source" empty="No incoming private connections." />
          {networks.length > 0 && (
            <p className="flex gap-1.5 text-xs text-warn">
              <Network aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>Also on shared {networks.length === 1 ? "network" : "networks"} {networks.map((network) => network.name).join(", ")}: every member reaches it on all ports.</span>
            </p>
          )}
          {onShowGraph && (outgoing.length > 0 || incoming.length > 0) && (
            <Button size="sm" variant="ghost" onClick={onShowGraph}>
              <Waypoints aria-hidden className="size-3.5" />
              Show in graph
            </Button>
          )}
        </>
      )}
      <RecentOperations resource={resource} />
    </div>
  );
}

function Dependencies({ title, description, connections, other, empty }: { title: string; description: string; connections: PrivateConnection[]; other: "source" | "target"; empty: string }) {
  return (
    <div>
      <h4 className="text-[11px] font-medium text-fg-subtle">
        {title} <span className="font-normal">· {connections.length}</span>
      </h4>
      {connections.length === 0 ? (
        <p className="text-xs text-fg-muted">{empty}</p>
      ) : (
        <ul aria-label={description} className="mt-1 space-y-1">
          {connections.map((connection) => (
            <li key={connection.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
              <span className="min-w-0 break-words text-fg">
                {connection[other].id && !connection[other].restricted ? (
                  <Link to="/resources/$resourceId" params={{ resourceId: connection[other].id }} className={listLinkClass}>
                    {endpointLabel(connection[other])}
                  </Link>
                ) : (
                  endpointLabel(connection[other])
                )}{" "}
                <span className="font-mono text-xs text-fg-muted">{connection.alias ?? "port"}:{connection.port}</span>
              </span>
              <StatusLabel {...connectionStates[connection.state]} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RecentOperations({ resource }: { resource: WorkloadSummary }) {
  const operations = useQuery(workloadOperationsQuery(resource.id));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-[11px] font-medium text-fg-subtle">Recent operations</h4>
        <Link to="/resources/$resourceId/operations" params={{ resourceId: resource.id }} className="rounded text-xs text-fg-muted hover:text-fg">
          View all
        </Link>
      </div>
      {operations.isPending ? (
        <p className="text-xs text-fg-muted">Loading…</p>
      ) : operations.isError ? (
        <QueryError what="operations" error={operations.error} onRetry={() => void operations.refetch()} retrying={operations.isFetching} />
      ) : operations.data.length === 0 ? (
        <p className="text-xs text-fg-muted">No operations yet.</p>
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {operations.data.slice(0, 3).map((operation) => (
            <li key={operation.id} className="flex items-center justify-between gap-3 py-1.5 text-xs">
              <Link to="/operations/$operationId" params={{ operationId: operation.id }} className={`${listLinkClass} text-[13px]`}>
                {operationLabel(operation, resource.kind)}
              </Link>
              <span className="flex items-center gap-3 text-fg-muted">
                <span>{stateLabels[operation.state]}</span>
                <RelativeTime value={operation.created_at} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
