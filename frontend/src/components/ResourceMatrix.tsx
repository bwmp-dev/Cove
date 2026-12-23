import { Link } from "@tanstack/react-router";
import { ArrowLeftRight, ChevronRight } from "lucide-react";
import { Fragment, useId, useState } from "react";
import type { Environment, Project } from "../api/projects";
import type { WorkloadSummary } from "../api/types";
import { countLabel, previewEnvironments, productionEnvironments } from "../lib/hierarchy";
import { resourceTypeLabel } from "../lib/operations";
import { buttonClass, listLinkClass, tableHeadClass } from "../lib/styles";
import { RelativeTime } from "./RelativeTime";
import { ResourceIcon } from "./ResourceIcon";
import { needsAttention, operationLabel, resourceState, useLastOperations, type LastOperation } from "./resourceStatus";
import { Select } from "./Select";
import { StatusLabel } from "./status";
import { Button, Notice, QueryError, Section } from "./ui";
import { useMediaQuery } from "./useMediaQuery";
import { ViewSwitcher } from "./ViewSwitcher";

export interface MatrixRow {
  name: string;
  // Keyed by environment id.
  cells: Map<string, WorkloadSummary>;
}

// Lines up resources by name across environments. Resources are matched by name only: a shared name
// says nothing about whether the resources run the same code or can reach each other.
export function matrixRows(resources: WorkloadSummary[]): MatrixRow[] {
  const rows = new Map<string, MatrixRow>();
  for (const resource of resources) {
    if (!resource.environment_id) continue;
    let row = rows.get(resource.name);
    if (!row) {
      row = { name: resource.name, cells: new Map() };
      rows.set(resource.name, row);
    }
    row.cells.set(resource.environment_id, resource);
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

type Status = (resource: WorkloadSummary) => ReturnType<typeof resourceState>;

// A difference between environments a person created. Previews hold partial copies by design, so they
// never count as a difference.
export function rowDifference(row: MatrixRow, environments: Environment[], status: Status): string | null {
  const present = environments.filter((environment) => row.cells.has(environment.id));
  if (present.length === 0) return null;
  if (present.length < environments.length) return present.length === 1 ? `Only in ${present[0]!.name}` : `Not in ${environments.filter((environment) => !row.cells.has(environment.id)).map((environment) => environment.name).join(", ")}`;
  const labels = new Set(present.map((environment) => status(row.cells.get(environment.id)!).label));
  return labels.size > 1 ? "Status differs" : null;
}

function placementText(row: MatrixRow, environments: Environment[]) {
  const present = environments.filter((environment) => row.cells.has(environment.id));
  if (environments.length > 1 && present.length === environments.length) return "Everywhere";
  if (present.length === 1) return `${present[0]!.name} only`;
  return present.map((environment) => environment.name).join(", ");
}

export function ResourceMatrix({ project, resources }: { project: Project; resources: WorkloadSummary[] }) {
  const production = productionEnvironments(project);
  const previews = previewEnvironments(project);
  const columns = [...production, ...previews];
  const { operations, needsHistory, lastOperation } = useLastOperations(resources);
  const status = (resource: WorkloadSummary) => resourceState(resource, lastOperation(resource));
  const rows = matrixRows(resources);
  const differing = rows.filter((row) => rowDifference(row, production, status) !== null);
  const [filter, setFilter] = useState<"all" | "differences">("all");
  const [comparing, setComparing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  // Phones list each environment under the name; columns would hide every environment after the first.
  const wide = useMediaQuery("(min-width: 40rem)");
  const shared = resources.filter((resource) => !resource.environment_id).length;
  const environmentResources = resources.length - shared;
  const shown = filter === "differences" ? differing : rows;

  return (
    <Section
      title="Resources"
      description={`${countLabel(rows.length, "name")}, ${countLabel(environmentResources, "resource")} in environments. Each row lines up resources with the same name; a shared name does not mean they are connected.`}
      flush
      actions={
        production.length > 1 && (
          <Button aria-pressed={comparing} onClick={() => setComparing(!comparing)}>
            <ArrowLeftRight aria-hidden className="size-3.5" />
            {comparing ? "Show all environments" : "Compare"}
          </Button>
        )
      }
    >
      {needsHistory && operations.isError && (
        <div className="border-b border-line p-3">
          <QueryError what="recent operations" error={operations.error} onRetry={() => void operations.refetch()} retrying={operations.isFetching} />
        </div>
      )}
      {comparing ? (
        <EnvironmentComparison environments={production} rows={rows} status={status} shared={shared} onOpen={(name) => { setComparing(false); setFilter("all"); setOpen(name); }} />
      ) : rows.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-fg-muted">No resources in environments yet.</p>
      ) : (
        <>
          {production.length > 1 && (
            <div className="px-4 pt-1">
              <ViewSwitcher
                label="Resource names"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: <>All names <span className="font-normal text-fg-subtle tabular-nums">{rows.length}</span></> },
                  { value: "differences", label: <>Only differences <span className="font-normal text-fg-subtle tabular-nums">{differing.length}</span></> },
                ]}
              />
            </div>
          )}
          {shown.length === 0 ? (
            <p className="px-4 py-3 text-[13px] text-fg-muted">Every name is in each environment with the same status.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px] sm:min-w-max">
                <caption className="sr-only">Resources in {project.name} by environment</caption>
                <thead>
                  <tr className={tableHeadClass}>
                    <th scope="col" className="min-w-36 pl-4">Resource</th>
                    {wide && columns.map((environment) => (
                      <th key={environment.id} scope="col" className="min-w-36 py-2 pr-4 align-bottom">
                        <ColumnHeading project={project} environment={environment} rows={rows} status={status} />
                      </th>
                    ))}
                    <th scope="col" className="hidden min-w-36 pr-4 lg:table-cell">Placement</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => {
                    const expanded = open === row.name;
                    const first = [...row.cells.values()][0]!;
                    return (
                      <Fragment key={row.name}>
                        <tr className="border-b border-line align-top last:border-b-0 hover:bg-raised">
                          <th scope="row" className="py-2.5 pr-3 pl-4 font-normal">
                            <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : row.name)} className="flex min-w-0 items-center gap-1.5 rounded text-left">
                              <ChevronRight aria-hidden className={`size-3.5 shrink-0 text-fg-subtle transition-transform ${expanded ? "rotate-90" : ""}`} />
                              <span className="break-words font-medium text-fg">{row.name}</span>
                            </button>
                            <p className="pl-5 text-xs text-fg-muted">
                              {resourceTypeLabel(first.kind)}
                              <span className="lg:hidden"> · {placementText(row, production)}</span>
                            </p>
                            {!wide && (
                              <dl className="mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] gap-x-3 gap-y-1 pl-5">
                                {columns.map((environment) => {
                                  const resource = row.cells.get(environment.id);
                                  const state = resource && status(resource);
                                  return (
                                    <Fragment key={environment.id}>
                                      <dt className="text-xs wrap-anywhere text-fg-muted">{environment.preview_id ? `Preview ${environment.name}` : environment.name}</dt>
                                      <dd>{state ? <StatusLabel tone={state.tone} label={state.label} pulse={state.tone === "info"} /> : <span className="text-xs text-fg-subtle">{environment.preview_id ? "Not copied" : `Not in ${environment.name}`}</span>}</dd>
                                    </Fragment>
                                  );
                                })}
                              </dl>
                            )}
                          </th>
                          {wide && columns.map((environment) => {
                            const resource = row.cells.get(environment.id);
                            if (!resource) return <td key={environment.id} className="py-2.5 pr-4 text-xs text-fg-subtle">{environment.preview_id ? "Not copied" : `Not in ${environment.name}`}</td>;
                            const state = status(resource);
                            return (
                              <td key={environment.id} className="py-2.5 pr-4">
                                <StatusLabel tone={state.tone} label={state.label} pulse={state.tone === "info"} />
                                <span className="hidden pl-4 text-xs text-fg-muted sm:block">{resource.node}</span>
                              </td>
                            );
                          })}
                          <td className="hidden py-2.5 pr-4 text-xs text-fg-muted lg:table-cell">{placementText(row, production)}</td>
                        </tr>
                        {expanded && (
                          <tr className="border-b border-line">
                            <td colSpan={wide ? columns.length + 2 : 1} className="bg-panel p-0">
                              <RowDetail row={row} columns={columns} production={production} status={status} lastOperation={lastOperation} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {shared > 0 && <p className="border-t border-line px-4 py-2.5 text-xs text-fg-muted">{countLabel(shared, "project resource")} {shared === 1 ? "belongs" : "belong"} to the project rather than one environment and {shared === 1 ? "is" : "are"} listed under Project resources.</p>}
        </>
      )}
    </Section>
  );
}

function ColumnHeading({ project, environment, rows, status }: { project: Project; environment: Environment; rows: MatrixRow[]; status: Status }) {
  const resources = rows.flatMap((row) => row.cells.get(environment.id) ?? []);
  const failing = resources.filter((resource) => needsAttention(status(resource))).length;
  const summary = environment.preview_id ? `${countLabel(resources.length, "copy", "copies")}` : `${resources.length} · ${failing > 0 ? `${failing} need attention` : resources.length === 0 ? "empty" : "no failures"}`;
  return (
    <>
      <Link to="/projects/$projectId/environments/$environmentId" params={{ projectId: project.id, environmentId: environment.id }} className={`${listLinkClass} text-[13px]`}>
        {environment.preview_id ? `Preview ${environment.name}` : environment.name}
      </Link>
      <span className="block font-normal tabular-nums">{summary}</span>
    </>
  );
}

function RowDetail({ row, columns, production, status, lastOperation }: { row: MatrixRow; columns: Environment[]; production: Environment[]; status: Status; lastOperation: (resource: WorkloadSummary) => LastOperation | null }) {
  const difference = rowDifference(row, production, status);
  const nodes = new Set([...row.cells.values()].map((resource) => resource.node));
  const first = [...row.cells.values()][0]!;
  return (
    <div className="space-y-3 py-3 pr-4 pl-9">
      <ul className="divide-y divide-line text-xs">
        {columns.filter((environment) => row.cells.has(environment.id)).map((environment) => {
          const resource = row.cells.get(environment.id)!;
          const operation = lastOperation(resource);
          const state = status(resource);
          return (
            <li key={environment.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5">
              <Link to="/resources/$resourceId" params={{ resourceId: resource.id }} className={`${listLinkClass} text-[13px]`}>
                {environment.preview_id ? `Preview ${environment.name}` : environment.name}
              </Link>
              <span className="flex flex-wrap items-center gap-x-3 text-fg-muted">
                <StatusLabel tone={state.tone} label={state.label} />
                <span>{resource.node}</span>
                {operation && (
                  <span>
                    {operationLabel(operation, resource.kind)} <RelativeTime value={operation.created_at} />
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        <dt className="text-fg-subtle">Differences</dt>
        <dd className="text-fg-muted">{difference ?? "Same status in every environment it is in"}</dd>
        <dt className="text-fg-subtle">Nodes</dt>
        <dd className="text-fg-muted">{nodes.size === 1 ? `${[...nodes][0]} everywhere` : [...nodes].join(", ")}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Link to="/resources/$resourceId/operations" params={{ resourceId: first.id }} className={buttonClass("ghost", "", "sm")}>
          Operations
        </Link>
      </div>
    </div>
  );
}

function EnvironmentComparison({ environments, rows, status, shared, onOpen }: { environments: Environment[]; rows: MatrixRow[]; status: Status; shared: number; onOpen: (name: string) => void }) {
  const id = useId();
  const [leftId, setLeftId] = useState(environments[0]!.id);
  const [rightId, setRightId] = useState(environments[1]!.id);
  const [onlyDifferences, setOnlyDifferences] = useState(true);
  const left = environments.find((environment) => environment.id === leftId) ?? environments[0]!;
  const right = environments.find((environment) => environment.id === rightId) ?? environments[1]!;
  const pair = [left, right];
  const relevant = rows.filter((row) => row.cells.has(left.id) || row.cells.has(right.id));
  const differing = relevant.filter((row) => rowDifference(row, pair, status) !== null);
  const same = relevant.filter((row) => rowDifference(row, pair, status) === null);
  const shown = onlyDifferences ? differing : relevant;
  const others = environments.length - 2;
  const choose = (side: "left" | "right", value: string) => {
    if (side === "left") {
      if (value === rightId) setRightId(leftId);
      setLeftId(value);
    } else {
      if (value === leftId) setLeftId(rightId);
      setRightId(value);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3">
        {(["left", "right"] as const).map((side) => (
          <div key={side} className="min-w-0 flex-1 basis-36 sm:max-w-56 sm:flex-none">
            <label htmlFor={`${id}-${side}`} className="mb-1 block text-xs text-fg-muted">
              {side === "left" ? "Compare" : "With"}
            </label>
            <Select id={`${id}-${side}`} value={side === "left" ? left.id : right.id} onChange={(event) => choose(side, event.target.value)}>
              {environments.map((environment) => (
                <option key={environment.id} value={environment.id}>
                  {environment.name}
                </option>
              ))}
            </Select>
          </div>
        ))}
        <p role="status" className="ml-auto text-xs text-fg-muted">
          {countLabel(differing.length, "difference")}
          {others > 0 && ` · ${countLabel(others, "other environment")} and previews left out`}
        </p>
      </div>
      <div className="px-4 pt-1">
        <ViewSwitcher
          label="Compared names"
          value={onlyDifferences ? "differences" : "all"}
          onChange={(value) => setOnlyDifferences(value === "differences")}
          options={[
            { value: "differences", label: <>Only differences <span className="font-normal text-fg-subtle tabular-nums">{differing.length}</span></> },
            { value: "all", label: <>All names <span className="font-normal text-fg-subtle tabular-nums">{relevant.length}</span></> },
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <div className="p-4">
          <Notice tone="success" title="No differences">
            Every name in {left.name} and {right.name} is in both with the same status.
          </Notice>
        </div>
      ) : (
        <table className="w-full table-fixed text-left text-[13px]">
          <caption className="sr-only">
            {left.name} compared with {right.name}
          </caption>
          <thead>
            <tr className={tableHeadClass}>
              <th scope="col" className="pl-4">Resource</th>
              <th scope="col" className="w-[30%]">{left.name}</th>
              <th scope="col" className="w-[30%] pr-4">{right.name}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const difference = rowDifference(row, pair, status);
              return (
                <tr key={row.name} className="border-b border-line align-top last:border-b-0 hover:bg-raised">
                  <th scope="row" className="py-2.5 pr-3 pl-4 font-normal">
                    <button type="button" onClick={() => onOpen(row.name)} className={`${listLinkClass} break-words text-left`}>
                      {row.name}
                    </button>
                    <p className={`text-xs ${difference ? "text-fg" : "text-fg-muted"}`}>{difference ?? "Same"}</p>
                  </th>
                  {pair.map((environment, index) => {
                    const resource = row.cells.get(environment.id);
                    const padding = index === 1 ? "pr-4" : "pr-3";
                    if (!resource) return <td key={environment.id} className={`py-2.5 text-xs text-fg-subtle ${padding}`}>Not in {environment.name}</td>;
                    const state = status(resource);
                    return (
                      <td key={environment.id} className={`py-2.5 ${padding}`}>
                        <StatusLabel tone={state.tone} label={state.label} />
                        <span className="block truncate pl-4 text-xs text-fg-muted" title={resource.node}>{resource.node}</span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {onlyDifferences && (same.length > 0 || shared > 0) && (
        <p className="border-t border-line px-4 py-2.5 text-xs text-fg-muted">
          {same.length > 0 && `Same in both: ${same.map((row) => row.name).join(", ")}. `}
          {shared > 0 && `${countLabel(shared, "project resource")} ${shared === 1 ? "is" : "are"} shared by every environment.`}
        </p>
      )}
    </div>
  );
}

// Failed or interrupted resources anywhere in the project, below the matrix.
export function NeedsAttention({ project, resources }: { project: Project; resources: WorkloadSummary[] }) {
  const { lastOperation } = useLastOperations(resources);
  const failing = resources
    .map((resource) => ({ resource, operation: lastOperation(resource), state: resourceState(resource, lastOperation(resource)) }))
    .filter(({ state }) => needsAttention(state));
  const environmentName = (resource: WorkloadSummary) => {
    const environment = project.environments.find((item) => item.id === resource.environment_id);
    if (!environment) return "project resources";
    return environment.preview_id ? `Preview ${environment.name}` : environment.name;
  };
  return (
    <Section
      title="Needs attention"
      description={failing.length === 0 ? "No failed or interrupted operations." : `${countLabel(failing.length, "resource")} with a failed or interrupted last operation.`}
      flush={failing.length > 0}
      actions={
        <Link to="/operations" search={failing.length > 0 ? { state: "failed" } : {}} className={buttonClass("ghost")}>
          View operations
        </Link>
      }
    >
      {failing.length === 0 ? (
        <p className="text-[13px] text-fg-muted">{resources.length === 0 ? "No resources yet." : `All ${countLabel(resources.length, "resource")} are deployed, stopped on purpose or not deployed yet.`}</p>
      ) : (
        <ul aria-label={`Resources that need attention in ${project.name}`} className="divide-y divide-line">
          {failing.map(({ resource, operation, state }) => (
            <li key={resource.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 hover:bg-raised">
              <span className="flex min-w-0 flex-1 basis-48 items-center gap-2">
                <ResourceIcon kind={resource.kind} className="size-3.5 shrink-0 text-fg-subtle" />
                <Link to="/resources/$resourceId" params={{ resourceId: resource.id }} className={`${listLinkClass} break-words`}>
                  {resource.name}
                </Link>
              </span>
              <span className="flex flex-wrap items-center gap-x-3 text-xs text-fg-muted">
                <StatusLabel tone={state.tone} label={`${state.label} · ${environmentName(resource)}`} />
                {operation && (
                  <Link to="/operations/$operationId" params={{ operationId: operation.id }} className="rounded hover:text-fg">
                    <RelativeTime value={operation.created_at} />
                  </Link>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
