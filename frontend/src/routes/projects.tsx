import { storedProjects } from "../lib/project-history";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Folder, Plus, Search, Star, ChevronDown } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { errorMessage } from "../api/client";
import { pinsQuery, useSetPin } from "../api/organization";
import { projectsQuery, useCreateEnvironment, useCreateProject, type Project } from "../api/projects";
import { nodesQuery, workloadsQuery } from "../api/queries";
import type { WorkloadSummary } from "../api/types";
import { StatusDot } from "../components/status";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { healthStatuses, resourceHealth } from "../lib/resource-health";
import { Checkbox } from "../components/Checkbox";
import { PlacementRow } from "../components/EnvironmentList";
import { ClientPagination } from "../components/ListPagination";
import { Button, EmptyState, Field, LoadingRows, Notice, PageHeader, QueryError, Section } from "../components/ui";
import { countLabel, productionEnvironments, previewEnvironments } from "../lib/hierarchy";
import { useOnline } from "../lib/hooks";
import { canCreateProjects } from "../lib/permissions";
import { useSession } from "../lib/session";
import { buttonClass, inputClass, linkClass } from "../lib/styles";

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

function ProjectGroup({ project, resources }: { project: Project; resources: WorkloadSummary[] }) {
  const inProject = resources;
  const shared = inProject.filter((resource) => !resource.environment_id);
  const environments = productionEnvironments(project);
  const previews = previewEnvironments(project).length;
  return (
    <li>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 bg-panel px-3 py-2">
        <h2 id={`project-${project.id}`} className="min-w-0 max-w-full">
          <Link
            to="/projects/$projectId"
            params={{ projectId: project.id }}
            className="inline-flex max-w-full items-center gap-2 rounded text-sm font-semibold text-fg hover:underline hover:decoration-fg-subtle hover:underline-offset-4"
          >
            <Folder aria-hidden className="size-4 shrink-0 text-fg-muted" />
            <span className="min-w-0 break-words">{project.name}</span>
          </Link>
        </h2>
        <p className="text-xs text-fg-muted tabular-nums">
          {countLabel(environments.length, "environment")}
          {previews > 0 && ` · ${countLabel(previews, "preview")}`} · {countLabel(inProject.length, "resource")}
        </p>
      </div>
      {environments.length === 0 && shared.length === 0 ? (
        <p className="border-t border-line px-3 py-2.5 text-[13px] text-fg-muted sm:pl-9">
          No environments yet.{" "}
          <Link to="/projects/$projectId" params={{ projectId: project.id }} className={linkClass}>
            Open {project.name}
          </Link>
        </p>
      ) : (
        <ul aria-label={`Environments in ${project.name}`} className="divide-y divide-line border-t border-line">
          {shared.length > 0 && <PlacementRow projectId={project.id} name="Project resources" resources={shared} indent />}
          {environments.map((environment) => (
            <PlacementRow
              key={environment.id}
              projectId={project.id}
              environmentId={environment.id}
              name={environment.name}
              resources={inProject.filter((resource) => resource.environment_id === environment.id)}
              indent
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function directoryStatus(items: WorkloadSummary[]) {
  const states = new Set(items.map(resourceHealth));
  const status = (["failed", "interrupted", "active", "stopped", "undeployed", "deployed"] as const).find((id) => states.has(id));
  return healthStatuses.find((s) => s.id === status);
}

function PinnedProject({ project, items }: { project: Project; items: WorkloadSummary[] }) {
  const placements = [{ id: "", name: "Project resources" }, ...project.environments]
    .map(({ id, name }) => ({ id, name, status: directoryStatus(items.filter((item) => (item.environment_id ?? "") === id)) }))
    .filter((placement) => placement.id || placement.status);
  return (
    <Link
      className="min-w-0 space-y-2 rounded-md border border-line px-3 py-2 text-[13px] hover:bg-raised"
      to="/projects/$projectId"
      params={{ projectId: project.id }}
    >
      <span className="flex justify-between gap-2">
        <span className="truncate font-medium">{project.name}</span>
        <span className="shrink-0 text-xs text-fg-muted">{countLabel(items.length, "resource")}</span>
      </span>
      <span className="flex gap-0.5 overflow-hidden rounded-sm">
        {placements.map(({ id, name, status }) => (
          <span key={id} className={`h-1 flex-1 ${status?.bar ?? "bg-line"}`} title={name + " / " + (status?.label ?? "Empty")}>
            <span className="sr-only">
              {name} / {status?.label ?? "Empty"}
            </span>
          </span>
        ))}
      </span>
    </Link>
  );
}

function Directory({ projects, resources }: { projects: Project[]; resources: WorkloadSummary[] }) {
  const session = useSession();
  const pins = useQuery(pinsQuery);
  const setPin = useSetPin();
  const [recent] = useState(() => storedProjects(`cove.projects.${session?.user_id}.${session?.team_id}.recent`));
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "issues" | "pinned" | "previews">("all");
  const [expanded, setExpanded] = useState("");
  const needle = query.trim().toLowerCase();
  const byProject = new Map<string, WorkloadSummary[]>();
  for (const resource of resources) {
    if (!resource.project_id) continue;
    const group = byProject.get(resource.project_id);
    if (group) group.push(resource);
    else byProject.set(resource.project_id, [resource]);
  }
  const pinnedIds = new Set(pins.data?.filter((pin) => pin.kind === "project").map((pin) => pin.id));
  const entries = projects
    .map((project) => {
      const items = byProject.get(project.id) ?? [];
      return { project, items, status: directoryStatus(items), pinned: pinnedIds.has(project.id) };
    })
    .sort((a, b) => a.project.name.localeCompare(b.project.name));
  const visible = entries.filter(({ project, items, status, pinned }) => {
    if (filter === "issues" && status?.id !== "failed" && status?.id !== "interrupted") return false;
    if (filter === "pinned" && !pinned) return false;
    if (filter === "previews" && !previewEnvironments(project).length) return false;
    return !needle || [project, ...project.environments, ...items].some((item) => item.name.toLowerCase().includes(needle));
  });

  return (
    <Section title="Project directory" description={`${visible.length} of ${projects.length} projects`}>
      <label className="relative block">
        <Search aria-hidden className="absolute top-2.5 left-3 size-4 text-fg-muted" />
        <input
          type="search"
          aria-label="Search projects, environments and resources"
          className={inputClass + " h-10 pl-10!"}
          placeholder="Search projects, environments and resources"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <ViewSwitcher
        label="Filter projects"
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: "All projects" },
          { value: "issues", label: "Needs attention" },
          { value: "pinned", label: "Pinned" },
          { value: "previews", label: "With previews" },
        ]}
      />
      {pins.isError && <QueryError what="pinned projects" error={pins.error} onRetry={() => void pins.refetch()} retrying={pins.isFetching} />}
      {setPin.isError && (
        <Notice tone="error" title="Could not change the pin">
          {errorMessage(setPin.error)}
        </Notice>
      )}
      {!needle && filter === "all" && recent.some((id) => projects.some((project) => project.id === id)) && (
        <div className="flex flex-wrap items-center gap-3 border-b border-line py-3 text-xs text-fg-muted">
          Recently opened
          {recent
            .map((id) => projects.find((p) => p.id === id))
            .map(
              (project) =>
                project && (
                  <Link key={project.id} className={linkClass + " wrap-anywhere"} to="/projects/$projectId" params={{ projectId: project.id }}>
                    {project.name}
                  </Link>
                ),
            )}
        </div>
      )}
      {!needle && filter === "all" && entries.some((e) => e.pinned) && (
        <div className="space-y-2 py-3">
          <h3 className="text-xs font-medium text-fg-muted">Pinned</h3>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {entries
              .filter((e) => e.pinned)
              .map(({ project, items }) => (
                <PinnedProject key={project.id} project={project} items={items} />
              ))}
          </div>
        </div>
      )}
      <ClientPagination rows={visible} pageSize={20} resetKey={`${needle}|${filter}`} label="Project pages" noun="projects">
        {(rows) => (
      <ul aria-label="Projects" className="grid items-start gap-x-5 md:grid-cols-2 xl:grid-cols-4">
        {rows.map(({ project, items, status, pinned }) => (
          <li
            key={project.id}
            className={expanded === project.id ? "col-span-full min-w-0 border-b border-line bg-panel" : "min-w-0 border-b border-line"}
          >
            <div className="flex min-h-11 items-center gap-2 text-[13px]">
              <div className="min-w-0 flex-1 py-2">
                <Link
                  className="block truncate rounded font-medium hover:underline"
                  title={project.name}
                  to="/projects/$projectId"
                  params={{ projectId: project.id }}
                >
                  {project.name}
                </Link>
                <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-fg-muted tabular-nums">
                  {status && (
                    <>
                      <StatusDot tone={status.tone} />
                      <span>{status.label}</span>
                      <span aria-hidden>·</span>
                    </>
                  )}
                  <span>{items.length ? countLabel(items.length, "resource") : "No resources"}</span>
                </p>
              </div>
              <button
                type="button"
                className="p-1.5 pointer-coarse:p-3 text-fg-subtle hover:text-fg aria-pressed:text-warn"
                aria-label={`Pin ${project.name}`}
                aria-pressed={pinned}
                disabled={pins.isPending}
                onClick={() => setPin.mutate({ kind: "project", id: project.id, pinned: !pinned })}
              >
                <Star className="size-3.5" aria-hidden fill={pinned ? "currentColor" : "none"} />
              </button>
              <button
                type="button"
                aria-label={`Inspect ${project.name}`}
                aria-expanded={expanded === project.id}
                className="p-1.5 pointer-coarse:p-3 text-fg-muted hover:text-fg"
                onClick={() => setExpanded(expanded === project.id ? "" : project.id)}
              >
                <ChevronDown aria-hidden className={expanded === project.id ? "size-4 rotate-180" : "size-4"} />
              </button>
            </div>
            {needle &&
              project.environments
                .filter((env) => env.name.toLowerCase().includes(needle))
                .map((env) => (
                  <Link
                    key={env.id}
                    className={linkClass + " block py-2 pl-4 text-xs wrap-anywhere"}
                    to="/projects/$projectId/environments/$environmentId"
                    params={{ projectId: project.id, environmentId: env.id }}
                  >
                    Environment / {env.name}
                  </Link>
                ))}
            {needle &&
              items
                .filter((r) => r.name.toLowerCase().includes(needle))
                .map((r) => (
                  <Link
                    key={r.id}
                    className={linkClass + " block py-1 pl-4 text-xs wrap-anywhere"}
                    to="/resources/$resourceId"
                    params={{ resourceId: r.id }}
                  >
                    {r.environment ?? "Project"} / {r.name}
                  </Link>
                ))}
            {expanded === project.id && (
              <ul className="col-span-full">
                <ProjectGroup project={project} resources={items} />
              </ul>
            )}
          </li>
        ))}
      </ul>
        )}
      </ClientPagination>

      {!visible.length && (
        <EmptyState
          title="No matching projects"
          action={
            <Button
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Reset filters
            </Button>
          }
        />
      )}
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
