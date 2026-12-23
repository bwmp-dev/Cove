import { Activity } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { operationsQuery, workloadsQuery } from "../api/queries";
import { FilterSelect, FilterToolbar, NoMatches } from "../components/FilterToolbar";
import { ClientPagination } from "../components/ListPagination";
import { OperationsTable } from "../components/OperationsTable";
import { EmptyState, LoadingRows, PageHeader, QueryError, Section } from "../components/ui";
import { actionLabels, isActive, matchesSearch, parseOperationsSearch, stateFilters, type OperationsSearch } from "../lib/operations";

const route = getRouteApi("/app/operations");

export function OperationsPage() {
  const search = route.useSearch();
  const navigate = useNavigate({ from: "/operations" });
  const operations = useQuery(operationsQuery);
  const workloads = useQuery(workloadsQuery);
  const [actionFilter, setActionFilter] = useState("");
  const [project, setProject] = useState("");
  const projects = useMemo(() => {
    const choices = new Map<string, string>();
    for (const resource of workloads.data ?? []) {
      if (resource.project_id && resource.project) choices.set(resource.project_id, resource.project);
    }
    return [...choices].sort((a, b) => a[1].localeCompare(b[1]));
  }, [workloads.data]);
  const resources = useMemo(
    () => (workloads.data ?? []).filter((resource) => !project || resource.project_id === project),
    [project, workloads.data],
  );
  const [text, setText] = useState("");

  const names = useMemo(
    () => new Map(resources.map((workload) => [workload.id, [workload.project, workload.environment, workload.name].filter(Boolean).join(" / ")])),
    [resources],
  );
  const query = text.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      (operations.data ?? []).filter((operation) => {
        if (project && !names.has(operation.workload_id)) return false;
        if ((actionFilter && operation.action !== actionFilter) || !matchesSearch(operation, search)) return false;
        if (!query) return true;
        const action = actionLabels[operation.action] ?? operation.action;
        return [action, names.get(operation.workload_id) ?? "", operation.id].some((value) => value.toLowerCase().includes(query));
      }),
    [operations.data, search, query, names, actionFilter, project],
  );
  const filtering = Boolean(search.state || search.workload || query || actionFilter || project);
  const activeCount = operations.data?.filter((operation) => isActive(operation.state)).length ?? 0;

  function setFilter(patch: Partial<OperationsSearch>) {
    void navigate({ search: (current) => parseOperationsSearch({ ...current, ...patch }), replace: true });
  }

  function reset() {
    setText("");
    setActionFilter("");
    setProject("");
    void navigate({ search: {}, replace: true });
  }

  let body;
  if (operations.isPending) {
    body = <LoadingRows label="Loading operations" />;
  } else if (operations.isError && !operations.data) {
    body = (
      <div className="px-4 py-5 sm:px-6">
        <QueryError what="operations" error={operations.error} onRetry={() => void operations.refetch()} retrying={operations.isFetching} />
      </div>
    );
  } else if (operations.data.length === 0) {
    body = (
      <EmptyState title="No operations yet">
        Operations appear here when a resource is deployed, started, stopped, restarted, backed up or restored.
      </EmptyState>
    );
  } else {
    body = (
      <>
        {operations.isRefetchError && (
          <div className="px-4 pt-4 sm:px-6">
            <QueryError
              what="the latest operations"
              error={operations.error}
              onRetry={() => void operations.refetch()}
              retrying={operations.isFetching}
            />
          </div>
        )}
        <Section title="Recent operations" description="Search and filters apply to the 100 most recent operations." flush>
          <div className="grid grid-cols-2 divide-x divide-line border-b border-line sm:grid-cols-4">
            {(["all", "active", "failed", "interrupted"] as const).map((state) => (
              <button
                type="button"
                key={state}
                aria-pressed={(search.state ?? "all") === state}
                className="px-4 py-3 text-left text-xs text-fg-muted hover:bg-hover aria-pressed:bg-raised"
                onClick={() => setFilter({ state: state === "all" ? undefined : state })}
              >
                {stateFilters[state]}
                <span className="mt-1 block text-lg font-medium text-fg tabular-nums">
                  {operations.data.filter((op) => matchesSearch(op, state === "all" ? {} : { state })).length}
                </span>
              </button>
            ))}
          </div>
          <FilterToolbar
            label="Filter operations"
            search={text}
            onSearch={setText}
            searchPlaceholder="Search action, resource or ID"
            active={filtering}
            onReset={reset}
            summary={filtering ? `${filtered.length} of ${operations.data.length} operations` : `${operations.data.length} operations`}
          >
            {projects.length > 0 && (
              <FilterSelect
                id="filter-project"
                label="Project"
                value={project}
                onChange={(value) => {
                  setProject(value);
                  if (search.workload) setFilter({ workload: undefined });
                }}
              >
                <option value="">All projects</option>
                {projects.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </FilterSelect>
            )}
            <FilterSelect id="filter-action" label="Action" value={actionFilter} onChange={setActionFilter}>
              <option value="">All actions</option>
              {Object.entries(actionLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect
              id="filter-state"
              label="Status"
              value={search.state ?? "all"}
              onChange={(value) => setFilter({ state: value as OperationsSearch["state"] })}
            >
              {Object.entries(stateFilters).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect id="filter-workload" label="Resource" value={search.workload ?? ""} onChange={(value) => setFilter({ workload: value })}>
              <option value="">All resources</option>
              {resources.map((workload) => (
                <option key={workload.id} value={workload.id}>
                  {names.get(workload.id)}
                </option>
              ))}
            </FilterSelect>
          </FilterToolbar>
          {filtered.length === 0 ? (
            <NoMatches what="operations" scope="None of the 100 most recent operations match the search and filters." onReset={reset} />
          ) : (
            (["Needs attention", "In progress", "Finished"] as const).map((group) => {
              const rows = filtered.filter(
                (op) =>
                  group === (["failed", "interrupted"].includes(op.state) ? "Needs attention" : isActive(op.state) ? "In progress" : "Finished"),
              );
              return rows.length ? (
                <div key={group}>
                  <h3 className="border-y border-line bg-panel px-4 py-2 text-xs font-medium">
                    {group} · {rows.length}
                  </h3>
                  <ClientPagination rows={rows} resetKey={JSON.stringify([query,search])} label={group+" pages"} noun="operations">{page => <OperationsTable operations={page} history={operations.data} resources={workloads.data ?? []} caption={group} />}</ClientPagination>
                </div>
              ) : null;
            })
          )}
        </Section>
      </>
    );
  }

  return (
    <>
      <PageHeader
        icon={<Activity aria-hidden />}
        title="Operations"
        description={
          activeCount > 0
            ? `${activeCount} active. The 100 most recent operations, refreshed automatically.`
            : "The 100 most recent operations on resources you can access."
        }
      />
      {body}
    </>
  );
}
