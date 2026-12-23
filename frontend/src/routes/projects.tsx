import { storedProjects } from "../lib/project-history";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Folder, Plus, Star } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { errorMessage } from "../api/client";
import { pinsQuery, useSetPin } from "../api/organization";
import { projectsQuery, useCreateEnvironment, useCreateProject, type Project } from "../api/projects";
import { nodesQuery, workloadsQuery } from "../api/queries";
import type { WorkloadSummary } from "../api/types";
import { StatusLabel } from "../components/status";
import { healthStatuses, resourceHealth } from "../lib/resource-health";
import { Checkbox } from "../components/Checkbox";
import { PlacementRow } from "../components/EnvironmentList";
import { FilterSelect, FilterToolbar, NoMatches } from "../components/FilterToolbar";
import { ClientPagination } from "../components/ListPagination";
import { Button, EmptyState, Field, LoadingRows, Notice, PageHeader, QueryError, Section } from "../components/ui";
import { countLabel, nodeNames, productionEnvironments, previewEnvironments } from "../lib/hierarchy";
import { useOnline } from "../lib/hooks";
import { canCreateProjects } from "../lib/permissions";
import { useSession } from "../lib/session";
import { buttonClass, inputClass, linkClass, listLinkClass } from "../lib/styles";

function CreateProject({ onClose }: { onClose: () => void }) {
  const id = useId();
  const online = useOnline();
  const navigate = useNavigate();
  const project = useCreateProject();
  const environment = useCreateEnvironment();
  const [name, setName] = useState("");
  const [withProduction, setWithProduction] = useState(true);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === "") return;
    project.mutate(trimmed, {
      onSuccess: ({ id: projectId }) => {
        if (!withProduction) {
          void navigate({ to: "/projects/$projectId", params: { projectId } });
          return;
        }
        environment.mutate(
          { projectId, name: "production" },
          {
            onSuccess: ({ id: environmentId }) =>
              void navigate({ to: "/projects/$projectId/environments/$environmentId", params: { projectId, environmentId } }),
          },
        );
      },
    });
  }

  const createdId = project.data?.id;
  return (
    <Section
      width="form"
      title="New project"
      description="A project groups the resources of one product or system. Add environments to separate production from staging or development."
    >
      {createdId && environment.isError ? (
        <Notice
          tone="warn"
          title="Project created without an environment"
          action={
            <Link to="/projects/$projectId" params={{ projectId: createdId }} className={buttonClass("secondary")}>
              Open project
            </Link>
          }
        >
          The production environment could not be created: {errorMessage(environment.error)} Add it from the project page.
        </Notice>
      ) : (
        <form className="max-w-lg space-y-4" onSubmit={submit}>
          <Field id={`${id}-name`} label="Project name">
            <input
              id={`${id}-name`}
              className={inputClass}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              pattern=".*\S.*"
              title="Enter a project name"
              maxLength={120}
              autoComplete="off"
            />
          </Field>
          <label className="flex items-start gap-2.5 text-[13px] text-fg">
            <Checkbox checked={withProduction} onChange={(event) => setWithProduction(event.target.checked)} />
            <span>
              Create a production environment
              <span className="block text-xs text-fg-muted">More environments can be added later.</span>
            </span>
          </label>
          {project.isError && (
            <Notice tone="error" title="Could not create the project">
              {errorMessage(project.error)}
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={!online} pending={project.isPending || environment.isPending}>
              Create project
            </Button>
            <Button variant="ghost" onClick={onClose} disabled={project.isPending || environment.isPending}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}

const pageSize = 20;

const directoryFilters = { all: "All projects", issues: "Needs attention", pinned: "Pinned", previews: "With previews" };

// The most urgent state in the project, with how many resources share it when they differ.
function directoryStatus(items: WorkloadSummary[]) {
  const states = items.map(resourceHealth);
  const id = (["failed", "interrupted", "active", "stopped", "undeployed", "deployed"] as const).find((state) => states.includes(state));
  const status = healthStatuses.find((item) => item.id === id);
  if (!status) return undefined;
  const count = states.filter((state) => state === id).length;
  return { ...status, label: count === items.length ? status.label : `${count} of ${items.length} ${status.label.toLowerCase()}` };
}

function environmentsText(project: Project) {
  const previews = previewEnvironments(project).length;
  const names = productionEnvironments(project)
    .map((environment) => environment.name)
    .join(", ");
  return [names, previews > 0 && countLabel(previews, "preview")].filter(Boolean).join(" · ") || "No environments";
}

function ProjectPlacements({ project, resources }: { project: Project; resources: WorkloadSummary[] }) {
  const shared = resources.filter((resource) => !resource.environment_id);
  const environments = productionEnvironments(project);
  if (environments.length === 0 && shared.length === 0) {
    return (
      <p className="border-t border-line bg-panel py-2.5 pr-3 pl-9 text-[13px] text-fg-muted pointer-coarse:pl-12">
        No environments yet.{" "}
        <Link to="/projects/$projectId" params={{ projectId: project.id }} className={linkClass}>
          Open {project.name}
        </Link>
      </p>
    );
  }
  return (
    <ul aria-label={`Environments in ${project.name}`} className="divide-y divide-line border-t border-line bg-panel">
      {shared.length > 0 && <PlacementRow projectId={project.id} name="Project resources" resources={shared} indent />}
      {environments.map((environment) => (
        <PlacementRow
          key={environment.id}
          projectId={project.id}
          environmentId={environment.id}
          name={environment.name}
          resources={resources.filter((resource) => resource.environment_id === environment.id)}
          indent
        />
      ))}
    </ul>
  );
}

function SearchMatches({ project, resources, needle }: { project: Project; resources: WorkloadSummary[]; needle: string }) {
  const environments = project.environments.filter((environment) => environment.name.toLowerCase().includes(needle));
  const matches = resources.filter((resource) => resource.name.toLowerCase().includes(needle));
  if (environments.length === 0 && matches.length === 0) return null;
  return (
    <ul aria-label={`Matches in ${project.name}`} className="flex flex-wrap gap-x-4 gap-y-1 pr-3 pb-2.5 pl-9 text-xs pointer-coarse:pl-12">
      {environments.map((environment) => (
        <li key={environment.id} className="min-w-0 wrap-anywhere">
          <Link className={listLinkClass} to="/projects/$projectId/environments/$environmentId" params={{ projectId: project.id, environmentId: environment.id }}>
            <span className="font-normal text-fg-muted">Environment /</span>{" "}
            {environment.name}
          </Link>
        </li>
      ))}
      {matches.map((resource) => (
        <li key={resource.id} className="min-w-0 wrap-anywhere">
          <Link className={listLinkClass} to="/resources/$resourceId" params={{ resourceId: resource.id }}>
            <span className="font-normal text-fg-muted">{resource.environment ?? "Project"} /</span>{" "}
            {resource.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

interface ProjectEntry {
  project: Project;
  items: WorkloadSummary[];
  status: ReturnType<typeof directoryStatus>;
  pinned: boolean;
}

// Pinned projects first, then by name.
function directoryEntries(projects: Project[], resources: WorkloadSummary[], pinnedIds: Set<string>): ProjectEntry[] {
  const byProject = new Map<string, WorkloadSummary[]>();
  for (const resource of resources) {
    if (!resource.project_id) continue;
    const group = byProject.get(resource.project_id);
    if (group) group.push(resource);
    else byProject.set(resource.project_id, [resource]);
  }
  return projects
    .map((project) => {
      const items = byProject.get(project.id) ?? [];
      return { project, items, status: directoryStatus(items), pinned: pinnedIds.has(project.id) };
    })
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.project.name.localeCompare(b.project.name));
}

function matchesFilter({ project, status, pinned }: ProjectEntry, filter: keyof typeof directoryFilters) {
  if (filter === "issues") return status?.id === "failed" || status?.id === "interrupted";
  if (filter === "pinned") return pinned;
  return filter === "all" || previewEnvironments(project).length > 0;
}

function matchesSearch({ project, items }: ProjectEntry, needle: string) {
  return !needle || [project, ...project.environments, ...items].some((item) => item.name.toLowerCase().includes(needle));
}

function ProjectRow({
  entry: { project, items, status, pinned },
  needle,
  open,
  pinsPending,
  onToggle,
  onPin,
}: {
  entry: ProjectEntry;
  needle: string;
  open: boolean;
  pinsPending: boolean;
  onToggle: () => void;
  onPin: () => void;
}) {
  const environments = environmentsText(project);
  const nodes = nodeNames(items).join(", ");
  return (
    <li className="min-w-0">
      {/* The name link covers the row; the two buttons sit above it. */}
      <div className="group relative flex min-h-11 items-center px-1.5 hover:bg-raised">
        <button
          type="button"
          aria-label={`Inspect ${project.name}`}
          title={open ? "Hide environments" : "Show environments"}
          aria-expanded={open}
          className="relative z-10 grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle hover:text-fg pointer-coarse:size-10"
          onClick={onToggle}
        >
          <ChevronRight aria-hidden className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-2 pl-0.5 text-xs text-fg-muted @2xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)_10rem_6rem] @4xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.8fr)_10rem_6rem]">
          <Link
            className="col-span-2 truncate rounded text-[13px] font-medium text-fg group-hover:underline group-hover:decoration-fg-subtle group-hover:underline-offset-4 after:absolute after:inset-0 @2xl:col-span-1"
            title={project.name}
            to="/projects/$projectId"
            params={{ projectId: project.id }}
          >
            {project.name}
          </Link>
          <span className="hidden truncate @2xl:block" title={environments}>
            {environments}
          </span>
          <span className="hidden truncate @4xl:block" title={nodes}>
            {nodes}
          </span>
          <span className={status ? "" : "hidden @2xl:block"}>
            {status && <StatusLabel tone={status.tone} label={status.label} pulse={status.id === "active"} />}
          </span>
          <span className={`tabular-nums @2xl:text-right ${status ? "text-right" : ""}`}>{items.length ? countLabel(items.length, "resource") : "No resources"}</span>
        </div>
        <button
          type="button"
          className="relative z-10 ml-1.5 grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle hover:text-fg aria-pressed:text-warn pointer-coarse:size-10"
          aria-label={`Pin ${project.name}`}
          title={pinned ? "Unpin project" : "Pin to the top"}
          aria-pressed={pinned}
          disabled={pinsPending}
          onClick={onPin}
        >
          <Star className="size-3.5" aria-hidden fill={pinned ? "currentColor" : "none"} />
        </button>
      </div>
      {needle && <SearchMatches project={project} resources={items} needle={needle} />}
      {open && <ProjectPlacements project={project} resources={items} />}
    </li>
  );
}

function Directory({ projects, resources }: { projects: Project[]; resources: WorkloadSummary[] }) {
  const session = useSession();
  const pins = useQuery(pinsQuery);
  const setPin = useSetPin();
  const [recentIds] = useState(() => storedProjects(`cove.projects.${session?.user_id}.${session?.team_id}.recent`));
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<keyof typeof directoryFilters>("all");
  const [expanded, setExpanded] = useState("");
  const needle = query.trim().toLowerCase();
  const filtering = needle !== "" || filter !== "all";
  const pinnedIds = new Set(pins.data?.filter((pin) => pin.kind === "project").map((pin) => pin.id));
  const visible = directoryEntries(projects, resources, pinnedIds).filter((entry) => matchesFilter(entry, filter) && matchesSearch(entry, needle));
  // Shortcuts only help once the directory is longer than the page that already lists every project.
  const recent =
    filtering || projects.length <= pageSize ? [] : recentIds.flatMap((id) => projects.find((project) => project.id === id) ?? []);

  function reset() {
    setQuery("");
    setFilter("all");
  }

  return (
    <Section title="Project directory" flush>
      <FilterToolbar
        label="Filter projects"
        search={query}
        onSearch={setQuery}
        searchPlaceholder="Search projects and resources"
        active={filtering}
        onReset={reset}
        summary={filtering ? `${visible.length} of ${projects.length} projects` : countLabel(projects.length, "project")}
      >
        <FilterSelect id="filter-projects" label="Show" value={filter} onChange={(value) => setFilter(value as typeof filter)}>
          {Object.entries(directoryFilters).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </FilterSelect>
      </FilterToolbar>
      {(pins.isError || setPin.isError) && (
        <div className="space-y-2 border-b border-line p-3">
          {pins.isError && <QueryError what="pinned projects" error={pins.error} onRetry={() => void pins.refetch()} retrying={pins.isFetching} />}
          {setPin.isError && (
            <Notice tone="error" title="Could not change the pin">
              {errorMessage(setPin.error)}
            </Notice>
          )}
        </div>
      )}
      {recent.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-3 py-2 text-xs text-fg-muted">
          Recently opened
          {recent.map((project) => (
            <Link key={project.id} className={`${listLinkClass} wrap-anywhere`} to="/projects/$projectId" params={{ projectId: project.id }}>
              {project.name}
            </Link>
          ))}
        </div>
      )}
      {visible.length === 0 && <NoMatches what="projects" onReset={reset} />}
      <ClientPagination rows={visible} pageSize={pageSize} resetKey={`${needle}|${filter}`} label="Project pages" noun="projects">
        {(rows) => (
          <ul aria-label="Projects" className="divide-y divide-line">
            {rows.map((entry) => (
              <ProjectRow
                key={entry.project.id}
                entry={entry}
                needle={needle}
                open={expanded === entry.project.id}
                pinsPending={pins.isPending}
                onToggle={() => setExpanded(expanded === entry.project.id ? "" : entry.project.id)}
                onPin={() => setPin.mutate({ kind: "project", id: entry.project.id, pinned: !entry.pinned })}
              />
            ))}
          </ul>
        )}
      </ClientPagination>
    </Section>
  );
}

function ProjectList({
  projects,
  resources,
  creating,
  allowed,
  newProject,
}: {
  projects: Project[];
  resources: WorkloadSummary[];
  creating: boolean;
  allowed: boolean;
  newProject: ReactNode;
}) {
  if (projects.length === 0) {
    if (creating) return null;
    return (
      <EmptyState title="No projects yet" action={newProject}>
        Projects hold resources directly or within optional environments such as production and staging. Each resource runs on one node, so an
        environment can span several nodes.
        {!allowed && " Ask a team owner or admin to create a project or grant you access to one."}
      </EmptyState>
    );
  }
  return <Directory projects={projects} resources={resources} />;
}

export function ProjectsPage() {
  const projects = useQuery(projectsQuery);
  const workloads = useQuery(workloadsQuery);
  const nodes = useQuery(nodesQuery);
  const [creating, setCreating] = useState(false);
  const session = useSession();
  const allowed = canCreateProjects(session);
  const noReadyNode = nodes.data !== undefined && !nodes.data.some((node) => node.state === "ready");

  const newProject = allowed && (
    <Button variant="primary" onClick={() => setCreating(true)} disabled={creating}>
      <Plus aria-hidden className="size-3.5" />
      New project
    </Button>
  );

  let body;
  if (projects.isPending || workloads.isPending) {
    body = <LoadingRows label="Loading projects" />;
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
  } else {
    body = (
      <ProjectList
        key={session?.team_id}
        projects={projects.data}
        resources={workloads.data}
        creating={creating}
        allowed={allowed}
        newProject={newProject}
      />
    );
  }

  return (
    <>
      <PageHeader
        icon={<Folder aria-hidden />}
        title="Projects"
        description="Every resource belongs to a project. Use environments to separate production from staging."
        actions={newProject}
      />
      {noReadyNode && (
        <div className="px-4 pt-5 sm:px-6">
          <Notice
            tone="warn"
            title="No ready nodes"
            action={
              <Link to="/nodes" className={buttonClass("secondary")}>
                Open nodes
              </Link>
            }
          >
            Resources run on a node that has passed SSH verification with Docker Compose available.
          </Notice>
        </div>
      )}
      {creating && <CreateProject onClose={() => setCreating(false)} />}
      {body}
    </>
  );
}
