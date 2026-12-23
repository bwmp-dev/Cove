import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Plus, Boxes, Tags } from "lucide-react";
import { useState } from "react";
import { projectsQuery } from "../api/projects";
import { inventoryQuery, nodesQuery } from "../api/queries";
import type { OperationState, WorkloadSummary } from "../api/types";
import { FilterSelect, FilterToolbar, NoMatches } from "../components/FilterToolbar";
import { ResourceTable } from "../components/ResourceTable";
import { StatusDot } from "../components/status";
import { Button, EmptyState, LoadingRows, PageHeader, QueryError, Section } from "../components/ui";
import { countLabel } from "../lib/hierarchy";
import { isActive, resourceTypeLabel } from "../lib/operations";
import { healthStatuses, resourceHealth } from "../lib/resource-health";
import { buttonClass } from "../lib/styles";
import { can, canCreateProjects } from "../lib/permissions";
import { useSession } from "../lib/session";

function NewResourceLink() {
  return (
    <Link to="/resources/new" className={buttonClass("primary")}>
      <Plus aria-hidden className="size-3.5" />
      New resource
    </Link>
  );
}

const lastOperationFilters = {
  active: "Queued or running",
  succeeded: "Succeeded",
  failed: "Failed or interrupted",
  cancelled: "Cancelled",
  none: "None",
} as const;

function lastOperationFilter(state: OperationState | undefined): keyof typeof lastOperationFilters {
  if (!state) return "none";
  if (isActive(state)) return "active";
  if (state === "failed" || state === "interrupted") return "failed";
  return state;
}

// Failures come first, then work in progress; everything else keeps the order the API returned.
const urgent = ["failed", "interrupted", "active"];

function urgency(resource: WorkloadSummary) {
  const index = urgent.indexOf(resourceHealth(resource));
  return index < 0 ? urgent.length : index;
}

function useInventory() {
  const projects = useQuery(projectsQuery);
  const workloads = useQuery(inventoryQuery);
  return { projects, workloads };
}

export function WorkloadsPage() {
  const { projects, workloads } = useInventory();
  const [grouped, setGrouped] = useState(false);
  const { health } = useSearch({ from: "/app/resources" });
  const navigate = useNavigate({ from: "/resources" });
  const selected = health ? new Set(health.split(",")) : null;
  const nodes = useQuery(nodesQuery);
  const [placement, setPlacement] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [node, setNode] = useState("");
  const [type, setType] = useState("");
  const hasReadyNode = nodes.data?.some((node) => node.state === "ready");
  const session = useSession();
  const canCreate =
    canCreateProjects(session) ||
    (projects.data?.some(
      (project) => can(project.permissions, "edit") || project.environments.some((environment) => can(environment.permissions, "edit")),
    ) ??
      false);

  let body;
  if (projects.isPending || workloads.isPending) {
    body = <LoadingRows label="Loading resources" />;
  } else if (projects.isError || workloads.isError) {
    const failed = projects.isError ? projects : workloads;
    body = (
      <div className="px-4 pt-5 sm:px-6">
        <QueryError
          what={projects.isError ? "projects" : "resources"}
          error={failed.error}
          onRetry={() => void failed.refetch()}
          retrying={failed.isFetching}
        />
      </div>
    );
  } else if (workloads.data.length === 0) {
    body = (
      <EmptyState
        title="No resources yet"
        action={
          hasReadyNode === false ? (
            <Link to="/nodes" className={buttonClass("primary")}>
              Set up a node
            </Link>
          ) : (
            canCreate && <NewResourceLink />
          )
        }
      >
        {hasReadyNode === false
          ? "Resources run on a ready node. Add a node and verify it before creating a resource."
          : "Create a resource from a template, a managed database, a Compose file or a Git repository, then deploy it to a ready node."}
      </EmptyState>
    );
  } else {
    const query = search.trim().toLowerCase();
    const filtering = Boolean(health || query || placement || status || node || type);
    const typeOptions = [...new Set(workloads.data.map((resource) => resource.kind || "service"))].sort();
    const nodeOptions = [...new Map(workloads.data.map((resource) => [resource.node_id, resource.node])).entries()].sort((a, b) =>
      a[1].localeCompare(b[1]),
    );
    const filtered = workloads.data.filter((resource) => {
      if (selected && !selected.has(resourceHealth(resource))) return false;
      if (query && !resource.name.toLowerCase().includes(query)) return false;
      if (node && resource.node_id !== node) return false;
      if (type && (resource.kind || "service") !== type) return false;
      if (status && lastOperationFilter(resource.last_operation?.state) !== status) return false;
      if (placement.startsWith("project:")) return resource.project_id === placement.slice(8);
      if (placement.startsWith("direct:")) return resource.project_id === placement.slice(7) && !resource.environment_id;
      return !placement || resource.environment_id === placement;
    }).sort((a, b) => urgency(a) - urgency(b));
    const reset = () => {
      if (health) void navigate({ search: {}, replace: true });
      setSearch("");
      setPlacement("");
      setStatus("");
      setNode("");
      setType("");
    };
    body = (
      <Section
        title="Resources"
        actions={
          <Button size="sm" aria-pressed={grouped} onClick={() => setGrouped(!grouped)}>
            Group by project
          </Button>
        }
        description={
          selected
            ? "Status: " +
              healthStatuses
                .filter(({ id }) => selected.has(id))
                .map(({ label }) => label)
                .join(", ")
            : undefined
        }
        flush
      >
        <div className="flex flex-wrap gap-2 border-b border-line p-3">
          {healthStatuses.map(({ id, label, tone }) => (
            <Button
              size="sm"
              key={id}
              variant={selected?.has(id) ? "secondary" : "ghost"}
              aria-pressed={!!selected?.has(id)}
              onClick={() => {
                const next = new Set(selected);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                void navigate({ search: next.size ? { health: [...next].join(",") } : {}, replace: true });
              }}
            >
              <StatusDot tone={tone} />
              {label} · {workloads.data.filter((row) => resourceHealth(row) === id).length}
            </Button>
          ))}
        </div>
        <FilterToolbar
          label="Filter resources"
          search={search}
          onSearch={setSearch}
          searchPlaceholder="Search by name"
          active={filtering}
          onReset={reset}
          summary={
            filtering ? `${filtered.length} of ${countLabel(workloads.data.length, "resource")}` : countLabel(workloads.data.length, "resource")
          }
        >
          <FilterSelect id="resource-placement" label="Project and environment" value={placement} onChange={setPlacement}>
            <option value="">All projects</option>
            {projects.data.map((project) => (
              <optgroup key={project.id} label={project.name}>
                <option value={`project:${project.id}`}>{project.name} / All resources</option>
                {can(project.permissions, "read") && <option value={`direct:${project.id}`}>{project.name} / Project resources</option>}
                {project.environments.map((environment) => (
                  <option key={environment.id} value={environment.id}>
                    {project.name} / {environment.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </FilterSelect>
          <FilterSelect id="resource-status" label="Last operation" value={status} onChange={setStatus}>
            <option value="">Any last operation</option>
            {Object.entries(lastOperationFilters).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </FilterSelect>
          {typeOptions.length > 1 && (
            <FilterSelect id="resource-type" label="Type" value={type} onChange={setType}>
              <option value="">All types</option>
              {typeOptions.map((value) => (
                <option key={value} value={value}>
                  {resourceTypeLabel(value)}
                </option>
              ))}
            </FilterSelect>
          )}
          {nodeOptions.length > 1 && (
            <FilterSelect id="resource-node" label="Node" value={node} onChange={setNode}>
              <option value="">All nodes</option>
              {nodeOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </FilterSelect>
          )}
        </FilterToolbar>
        {filtered.length === 0 ? (
          <NoMatches what="resources" onReset={reset} />
        ) : grouped ? (
          [...new Set(filtered.map((r) => r.project_id))].map((id) => {
            const label = projects.data.find((p) => p.id === id)?.name ?? "Unknown project";
            return (
              <div key={id}>
                <h3 className="border-y border-line bg-panel px-4 py-2 text-sm font-medium wrap-anywhere">{label}</h3>
                <ResourceTable resources={filtered.filter((r) => r.project_id === id)} projects={projects.data} caption={label} />
              </div>
            );
          })
        ) : (
          <ResourceTable resources={filtered} projects={projects.data} caption="Resources" />
        )}
      </Section>
    );
  }

  return (
    <>
      <PageHeader
        icon={<Boxes aria-hidden />}
        title="All resources"
        description="Every resource you can access, with its environment and node."
        actions={<><Link to="/resources/organize" className={buttonClass("secondary")}><Tags aria-hidden className="size-3.5" />Organize</Link>{canCreate && <NewResourceLink />}</>}
      />
      {body}
    </>
  );
}
