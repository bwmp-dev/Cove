import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Container, GitBranch, KeyRound, Plus, X } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { projectsQuery, type Project } from "../api/projects";
import { fetchPreviewCredentials, previewListQuery, previewQuery, recipeQuery, usePreviewList, useRequestPreview, type EnvironmentPreview, type PreviewResource, type PreviewStage, type PreviewState, type RecipeView } from "../api/previews";
import { CopyButton } from "../components/CopyButton";
import { Dialog } from "../components/ConfirmDialog";
import { PreviewActions } from "../components/PreviewActions";
import { PreviewImages } from "../components/PreviewImages";
import { PreviewLifecycle } from "../components/PreviewLifecycle";
import { PreviewRecipeEditor } from "../components/PreviewRecipe";
import { RelativeTime } from "../components/RelativeTime";
import { StatusLabel } from "../components/status";
import { Button, DefinitionList, Field, LoadingRows, Notice, QueryError, Section } from "../components/ui";
import { useMediaQuery } from "../components/useMediaQuery";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { countLabel } from "../lib/hierarchy";
import { useOnline } from "../lib/hooks";
import { can } from "../lib/permissions";
import { previewStates, shortRevision, stageLabels } from "../lib/previews";
import { buttonClass, inputClass, listLinkClass, tableHeadClass, tableRowClass } from "../lib/styles";

const layoutRoute = getRouteApi("/app/projects/$projectId");

type View = "previews" | "recipe";

export function ProjectPreviews() {
  const { projectId } = layoutRoute.useParams();
  const projects = useQuery(projectsQuery);
  const project = projects.data?.find((item) => item.id === projectId);
  const [view, setView] = useState<View>("previews");
  const list = useQuery({ ...previewListQuery(projectId), enabled: Boolean(project) });
  if (!project) return null;
  const count = list.data?.previews.length;
  return (
    <>
      <div className="px-4 pt-5 sm:px-6">
        <ViewSwitcher
          label="Preview pages"
          value={view}
          onChange={setView}
          options={[
            { value: "previews", label: <>Previews {count !== undefined && <span className="font-normal text-fg-subtle tabular-nums">{count}</span>}</> },
            { value: "recipe", label: "Recipe" },
          ]}
        />
      </div>
      {view === "previews" ? (
        <PreviewList project={project} onRecipe={() => setView("recipe")} />
      ) : (
        <>
          {can(project.permissions, "edit") ? (
            <PreviewRecipeEditor project={project} />
          ) : (
            <div className="px-4 pt-5 sm:px-6">
              <Notice>Project editors configure how previews are created.</Notice>
            </div>
          )}
          <PreviewImages projectId={project.id} />
        </>
      )}
    </>
  );
}

const groups: { title: string; states: PreviewState[] }[] = [
  { title: "Needs action", states: ["failed", "awaiting_approval"] },
  { title: "Creating", states: ["creating", "updating"] },
  { title: "Running · removed soonest first", states: ["ready"] },
  { title: "Removing", states: ["deleting"] },
];

// Ready previews that expire first come first; kept previews, which never expire, come last.
function byRemoval(a: EnvironmentPreview, b: EnvironmentPreview) {
  const at = (preview: EnvironmentPreview) => (preview.expires_at ? Date.parse(preview.expires_at) : Number.POSITIVE_INFINITY);
  return at(a) - at(b) || a.slug.localeCompare(b.slug);
}

function inUse(previews: EnvironmentPreview[]) {
  return previews.filter((preview) => preview.state !== "deleting").length;
}

function PreviewList({ project, onRecipe }: { project: Project; onRecipe: () => void }) {
  const list = usePreviewList(project.id);
  const recipe = useQuery(recipeQuery(project.id, ""));
  const wide = useMediaQuery("(min-width: 1024px)");
  const [requesting, setRequesting] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const editable = can(project.permissions, "edit");
  const previews = list.data?.previews ?? [];
  const selected = previews.find((preview) => preview.id === selectedId) ?? null;
  const used = inUse(previews);

  return (
    <Section
      title="Environment previews"
      description="Matching repository branches and CI image submissions each create or update an isolated preview, set up from production configuration and data as your saved recipe specifies."
      flush
      actions={
        editable && (
          <Button onClick={() => setRequesting(true)}>
            <Plus aria-hidden className="size-3.5" />
            New preview
          </Button>
        )
      }
    >
      {list.isPending ? (
        <LoadingRows label="Loading previews" rows={2} />
      ) : list.isError ? (
        <div className="p-4">
          <QueryError what="previews" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
        </div>
      ) : (
        <div className={selected && wide ? "grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]" : undefined}>
          <div className="min-w-0">
            <WaitingBranches waiting={list.data.waiting} recipe={recipe.data} used={used} />
            <PreviewGroups previews={previews} selectedId={selectedId} setSelectedId={setSelectedId} />
            <RecipeSummary recipe={recipe} used={used} onRecipe={onRecipe} />
          </div>
          {selected && wide && (
            <aside aria-label={`Preview ${selected.slug}`} className="min-w-0 border-l border-line">
              <PreviewInspector preview={selected} projectId={project.id} onClose={() => setSelectedId(null)} />
            </aside>
          )}
        </div>
      )}
      <Dialog open={Boolean(selected) && !wide} drawer title={selected ? `Preview ${selected.slug}` : "Preview"} onClose={() => setSelectedId(null)}>
        {selected && !wide && <PreviewInspector preview={selected} projectId={project.id} />}
      </Dialog>
      <Dialog open={requesting} drawer={!wide} title="New preview" onClose={() => setRequesting(false)}>
        {requesting && <RequestPreview projectId={project.id} previews={previews} onClose={() => setRequesting(false)} />}
      </Dialog>
    </Section>
  );
}

function RecipeSummary({ recipe, used, onRecipe }: { recipe: UseQueryResult<RecipeView>; used: number; onRecipe: () => void }) {
  if (!recipe.data) return null;
  const { recipe: saved } = recipe.data;
  const text = !recipe.data.saved
    ? "No recipe saved yet, so previews cannot be created."
    : !saved.enabled
      ? "Previews are turned off in the recipe."
      : [saved.repositories.length > 0 ? `${saved.branch_pattern} in ${countLabel(saved.repositories.length, "repository", "repositories")}` : "CI-built images only", saved.access === "private" ? "private" : "public", saved.require_approval ? "approval required" : "no approval", `${used} of ${saved.max_previews} in use`].join(" · ");
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs text-fg-muted">
      <p>
        <span className="text-fg-subtle">Recipe:</span> {text}
      </p>
      <Button size="sm" variant="ghost" onClick={onRecipe}>
        View recipe
      </Button>
    </div>
  );
}

function removalText(preview: EnvironmentPreview) {
  if (preview.state === "deleting") return <>Removing: {preview.delete_reason}</>;
  if (preview.expires_at) return <>Removed if inactive <RelativeTime value={preview.expires_at} /></>;
  return <>Kept until deleted</>;
}

function PreviewRow({ preview, selected, onSelect }: { preview: EnvironmentPreview; selected: boolean; onSelect: () => void }) {
  const state = previewStates[preview.state];
  return (
    <li className={`flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3 hover:bg-raised ${selected ? "bg-raised" : ""}`}>
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button type="button" aria-expanded={selected} onClick={onSelect} className={`${listLinkClass} break-all text-left text-[13px]`}>
            {preview.slug}
          </button>
          <StatusLabel tone={state.tone} label={state.label} pulse={state.tone === "info"} />
          <PreviewLifecycle preview={preview} compact />
          {preview.pinned && <span className="text-xs text-fg-muted">Kept</span>}
        </div>
        {preview.ci && (
          <p className="mt-1 flex min-w-0 items-center gap-x-1.5 text-xs text-fg-muted">
            <Container aria-hidden className="size-3 shrink-0 text-fg-subtle" />
            CI-built images
          </p>
        )}
        <ul className="mt-1 space-y-0.5 text-xs text-fg-muted empty:hidden">
          {preview.branches.map((branch) => (
            <li key={branch.repository_id} className="flex min-w-0 flex-wrap items-center gap-x-1.5">
              <GitBranch aria-hidden className="size-3 shrink-0 text-fg-subtle" />
              <span className="break-all font-mono">{branch.repository}</span>
              {branch.head ? <span className="font-mono text-fg">{shortRevision(branch.head)}</span> : <span>branch deleted; runs the pinned production revision</span>}
            </li>
          ))}
        </ul>
        {preview.state !== "ready" && <p className={`mt-1 text-xs ${preview.state === "failed" ? "text-bad" : "text-fg-muted"}`}>{preview.detail || stageLabels[preview.stage]}</p>}
        <p className="mt-1 text-xs text-fg-muted">{removalText(preview)}</p>
      </div>
      <PreviewActions preview={preview} size="sm" />
    </li>
  );
}

function PreviewInspector({ preview, projectId, onClose }: { preview: EnvironmentPreview; projectId: string; onClose?: () => void }) {
  const detail = useQuery(previewQuery(preview.id));
  const data = detail.data ?? preview;
  return (
    <div className="divide-y divide-line">
      <div className="flex flex-wrap items-start justify-between gap-2 p-4">
        <div className="min-w-0">
          {onClose && <h3 className="text-[13px] font-semibold break-all text-fg">Preview {data.slug}</h3>}
          <p className="text-xs text-fg-muted">Copied from the production environment when it was created. Production is only read.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.environment_id && (
            <Link to="/projects/$projectId/environments/$environmentId" params={{ projectId, environmentId: data.environment_id }} className={buttonClass("secondary", "", "sm")}>
              Open environment
            </Link>
          )}
          {onClose && (
            <Button size="sm" variant="ghost" onClick={onClose} aria-label={`Close preview ${data.slug}`} title="Close inspector">
              <X aria-hidden className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
      <PreviewBody data={data} />
      {detail.isError && (
        <div className="p-4">
          <QueryError what="the preview's resources" error={detail.error} onRetry={() => void detail.refetch()} retrying={detail.isFetching} />
        </div>
      )}
      <div className="space-y-2 p-4">
        <PreviewActions preview={data} />
        <p className="text-right text-xs text-fg-muted">Redeploy needs operate access; keeping, refreshing and deleting need edit access.</p>
      </div>
    </div>
  );
}

const requestSteps: PreviewStage[] = ["approval", "plan", "data", "connect", "deploy", "publish"];

function RequestPreview({ projectId, previews, onClose }: { projectId: string; previews: EnvironmentPreview[]; onClose: () => void }) {
  const id = useId();
  const online = useOnline();
  const create = useRequestPreview(projectId);
  const recipe = useQuery(recipeQuery(projectId, ""));
  const [suffix, setSuffix] = useState("");
  const saved = recipe.data?.recipe;
  const branchless = branchUnavailable(recipe.data);
  const prefix = saved?.branch_pattern.replace(/\*$/, "") ?? "";
  const branch = `${prefix}${suffix.trim() || "…"}`;
  const used = inUse(previews);
  const full = Boolean(recipe.data?.saved && saved && saved.max_previews > 0 && used >= saved.max_previews);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    create.mutate(suffix.trim(), { onSuccess: onClose });
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      {branchless && (
        <Notice tone="warn" title="Branch previews are not set up">
          Creating a preview from a branch needs an enabled, saved recipe with at least one selected repository. Previews from CI-built images are created by CI submissions, not here.
        </Notice>
      )}
      <Field id={id} label="Branch" hint="The branch must already exist in at least one selected repository. Creating it here counts as approval.">
        <div className="flex min-w-0 items-center rounded-md border border-line-input bg-panel focus-within:border-info focus-within:ring-1 focus-within:ring-info">
          <span className="shrink-0 pl-2.5 font-mono text-[13px] text-fg-muted">{prefix}</span>
          <input id={id} className={`${inputClass} border-0 pl-0.5 font-mono focus:ring-0`} value={suffix} onChange={(event) => setSuffix(event.target.value)} required maxLength={100} autoComplete="off" spellCheck={false} aria-describedby={`${id}-hint`} />
        </div>
      </Field>
      {recipe.isError && <QueryError what="the preview recipe" error={recipe.error} onRetry={() => void recipe.refetch()} retrying={recipe.isFetching} />}
      {recipe.data && !branchless && <RequestPlan data={recipe.data} branch={branch} suffix={suffix} />}
      {full && saved && (
        <Notice tone="warn" title="No preview slot is free">
          {used} of {saved.max_previews} in use. {branch} waits until a preview is removed.
        </Notice>
      )}
      {create.isError && (
        <Notice tone="error" title="Could not request the preview">
          {errorMessage(create.error)}
        </Notice>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={create.isPending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!online || branchless || suffix.trim() === ""} pending={create.isPending}>
          Create preview
        </Button>
      </div>
    </form>
  );
}

// Shown at the top of a preview environment's page: what runs, where its data came from and how to open it.
export function PreviewStatus({ previewId }: { previewId: string }) {
  const preview = useQuery(previewQuery(previewId));
  if (preview.isPending) {
    return (
      <Section title="Preview" flush>
        <LoadingRows label="Loading the preview" rows={2} />
      </Section>
    );
  }
  if (preview.isError) {
    return (
      <div className="px-4 pt-5 sm:px-6">
        <QueryError what="the preview" error={preview.error} onRetry={() => void preview.refetch()} retrying={preview.isFetching} />
      </div>
    );
  }
  const data = preview.data;
  return (
    <Section title={`Preview ${data.slug}`} description="Copied from the production environment when it was created. Production is only read." actions={<PreviewActions preview={data} />} flush>
      <div className="divide-y divide-line">
        <PreviewBody data={data} />
      </div>
    </Section>
  );
}

// Lifecycle, details and resources of one preview, on its environment page and in the previews inspector.
function PreviewBody({ data }: { data: EnvironmentPreview }) {
  const state = previewStates[data.state];
  const routes = (data.resources ?? []).flatMap((resource) => resource.routes.map((route) => ({ route, published: resource.published })));
  return (
    <>
      <div className="p-4">
        <PreviewLifecycle preview={data} />
      </div>
        <div className="p-4">
          {data.state === "failed" && (
            <div className="mb-4">
              <Notice tone="error" title={`Failed while ${stageLabels[data.stage].toLowerCase()}`}>
                {data.detail}
              </Notice>
            </div>
          )}
          <DefinitionList
            items={[
              { term: "Status", value: <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1"><StatusLabel tone={state.tone} label={state.label} pulse={state.tone === "info"} />{data.state !== "ready" && data.state !== "failed" && <span className="text-xs text-fg-muted">{stageLabels[data.stage]}</span>}</span> },
              sourceItem(data),
              { term: "Removal", value: removalText(data) },
              {
                term: "Access",
                value: routes.length === 0 ? <span className="text-fg-muted">No public routes</span> : (
                  <div className="space-y-1.5">
                    <ul className="space-y-0.5">
                      {routes.map(({ route, published }) => (
                        <li key={route} className="break-all">
                          {published ? (
                            <a href={`https://${route}`} target="_blank" rel="noreferrer" className={`${listLinkClass} font-mono text-xs`}>
                              {route}
                            </a>
                          ) : (
                            <span className="font-mono text-xs text-fg-muted">{route}</span>
                          )}
                          {!published && <span className="text-xs text-fg-muted"> · published once every resource is healthy</span>}
                        </li>
                      ))}
                    </ul>
                    {data.access === "private" ? can(data.permissions, "read_secrets") ? <Credentials previewId={data.id} /> : <p className="text-xs text-fg-muted">Password protected. Ask someone who can read secrets in the base environment for the credentials.</p> : <p className="text-xs text-warn">Public: anyone with the address can open it.</p>}
                  </div>
                ),
              },
            ]}
          />
        </div>
        <PreviewResources resources={data.resources ?? []} />
    </>
  );
}

function sourceItem(preview: EnvironmentPreview) {
  return preview.ci ? { term: "Source", value: "CI-built images" } : { term: "Branches", value: <PreviewBranches preview={preview} /> };
}

function PreviewBranches({ preview }: { preview: EnvironmentPreview }) {
  return (
    <ul className="space-y-0.5">
      {preview.branches.map((branch) => (
        <li key={branch.repository_id} className="break-all">
          <span className="font-mono text-xs">{branch.branch}</span> <span className="text-fg-muted">in</span> <span className="font-mono text-xs">{branch.repository}</span>{" "}
          {branch.head ? <span className="font-mono text-xs text-fg-muted">{shortRevision(branch.head)}</span> : <span className="text-xs text-fg-muted">(deleted)</span>}
        </li>
      ))}
    </ul>
  );
}

function Credentials({ previewId }: { previewId: string }) {
  const [credentials, setCredentials] = useState<{ username: string; password: string } | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function reveal() {
    setPending(true);
    setError("");
    try {
      setCredentials(await fetchPreviewCredentials(previewId));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }
  if (!credentials) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void reveal()} pending={pending}>
          <KeyRound aria-hidden className="size-3.5" />
          Show credentials
        </Button>
        {error && <span role="alert" className="text-xs text-bad">{error}</span>}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-fg-muted">
        Username <span className="font-mono text-fg">{credentials.username}</span> · password <span className="break-all font-mono text-fg">{credentials.password}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={credentials.password} label="Copy password" />
        <Button variant="ghost" onClick={() => setCredentials(null)}>
          Hide
        </Button>
      </div>
    </div>
  );
}

function PreviewResources({ resources }: { resources: PreviewResource[] }) {
  if (resources.length === 0) {
    return <p className="px-4 py-3 text-[13px] text-fg-muted">Resources are created once production revisions are pinned.</p>;
  }
  return (
    <table className="w-full table-fixed text-[13px]">
      <caption className="sr-only">Preview resources, what they run and where their data came from</caption>
      <thead>
        <tr className={`${tableHeadClass} text-left`}>
          <th scope="col" className="pl-4">Resource</th>
          <th scope="col" className="hidden md:table-cell">Runs</th>
          <th scope="col" className="hidden pr-4 lg:table-cell">Data</th>
        </tr>
      </thead>
      <tbody>
        {resources.map((resource) => (
          <tr key={resource.base_id} className={`${tableRowClass} align-top`}>
            <td className="py-2.5 pl-4 pr-3">
              <Link to="/resources/$resourceId" params={{ resourceId: resource.resource_id }} className={`${listLinkClass} break-words`}>
                {resource.name}
              </Link>
              <p className="text-xs text-fg-muted">{resource.kind === "job" ? "Job, disabled unless scheduled" : resource.deployed ? "Deployed" : "Waiting to deploy"}</p>
              <p className="text-xs text-fg-muted md:hidden"><RunsLabel resource={resource} /></p>
              <p className="text-xs text-fg-muted lg:hidden"><DataLabel resource={resource} /></p>
            </td>
            <td className="hidden py-2.5 pr-3 text-xs text-fg-muted md:table-cell"><RunsLabel resource={resource} /></td>
            <td className="hidden py-2.5 pr-4 text-xs text-fg-muted lg:table-cell"><DataLabel resource={resource} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RunsLabel({ resource }: { resource: PreviewResource }) {
  if (resource.source === "disabled") return <>Not running</>;
  if (resource.source === "ci") return <CIImages resource={resource} />;
  return (
    <>
      {resource.source === "branch" ? "Branch " : "Production "}
      {resource.revision ? <span className="font-mono text-fg">{shortRevision(resource.revision)}</span> : <span>release {shortRevision(resource.baseline_release)}</span>}
      {resource.source === "baseline" && resource.baseline_deployed_at && (
        <>
          {", deployed "}
          <RelativeTime value={resource.baseline_deployed_at} />
        </>
      )}
    </>
  );
}

function CIImages({ resource }: { resource: PreviewResource }) {
  const images = Object.entries(resource.ci_images ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return (
    <span className="block space-y-0.5">
      <span className="block">
        CI-built images{resource.revision && <>, revision <span className="font-mono break-all text-fg">{resource.revision}</span></>}
      </span>
      {images.length > 0 && (
        <span className="block space-y-0.5">
          {images.map(([service, image]) => (
            <span key={service} className="block font-mono break-all">
              <span className="text-fg">{service}</span> {image}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

function DataLabel({ resource }: { resource: PreviewResource }) {
  const seeded = resource.data_report?.seeded;
  const copies = (resource.data_report?.volumes ?? []).filter((volume) => volume.mode === "copy");
  if (resource.data_state === "none") return <>No stored data</>;
  if (resource.data_state === "failed") return <span className="text-bad">Copy failed</span>;
  if (resource.data_state !== "ready") return <>Copying from production…</>;
  return (
    <span className="block space-y-0.5">
      {resource.snapshot_at && (
        <span className="block">
          Database snapshot <RelativeTime value={resource.snapshot_at} />
          {seeded?.verified && seeded.rows !== undefined && `, ${seeded.tables ?? 0} tables and ${seeded.rows} rows verified`}
        </span>
      )}
      {copies.length > 0 && <span className="block">{copies.length} {copies.length === 1 ? "volume" : "volumes"} copied, digests verified</span>}
      {!resource.snapshot_at && copies.length === 0 && "Empty storage"}
    </span>
  );
}


function PreviewGroups({
  previews,
  selectedId,
  setSelectedId,
}: {
  previews: EnvironmentPreview[];
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
}) {
  return previews.length === 0 ? (
    <p className="px-4 py-3 text-[13px] text-fg-muted">
      No previews yet. Push a branch that matches the recipe, submit CI-built images, or create one from an existing branch.
    </p>
  ) : (
    groups.map((group) => {
      const members = previews.filter((preview) => group.states.includes(preview.state)).sort(byRemoval);
      if (members.length === 0) return null;
      return (
        <section key={group.title} aria-label={group.title}>
          <h3 className="flex items-center justify-between border-b border-line bg-panel px-4 py-1.5 text-[11px] font-medium text-fg-subtle">
            {group.title}
            <span className="tabular-nums">{members.length}</span>
          </h3>
          <ul className="divide-y divide-line border-b border-line">
            {members.map((preview) => (
              <PreviewRow
                key={preview.id}
                preview={preview}
                selected={preview.id === selectedId}
                onSelect={() => setSelectedId(preview.id === selectedId ? null : preview.id)}
              />
            ))}
          </ul>
        </section>
      );
    })
  );
}

function RequestPlan({ data, branch, suffix }: { data: RecipeView; branch: string; suffix: string }) {
  const saved = data.recipe;
  const included = (data.plan?.resources ?? []).filter((resource) => resource.included);
  const copied = included.filter((resource) => resource.database?.mode === "copy" || resource.volumes.some((volume) => volume.mode === "copy"));
  const details: Record<PreviewStage, string> = {
    approval: saved?.require_approval ? "Skipped: you approve by creating it" : "Not required by the recipe",
    plan: `Branch heads where ${branch} exists; other resources run the deployed production revision`,
    data: copied.length > 0 ? `${copied.map((resource) => resource.name).join(", ")}: copied from production, which is only read` : "No stored data is copied",
    connect: "Copies of production's private connections between included resources",
    deploy: included.length > 0 ? included.map((resource) => resource.name).join(", ") : "The resources the recipe includes",
    publish: saved
      ? `${saved.domain_template.replaceAll("{preview}", suffix.trim() || "…")}, ${saved.access === "private" ? "password protected" : "public"}`
      : "Routes from the recipe's domain template",
    ready: "",
    remove: "",
  };
  return (
    <div>
      <h3 className="text-[13px] font-semibold text-fg">What happens next</h3>
      <ol className="mt-2 space-y-2">
        {requestSteps.map((stage, index) => (
          <li key={stage} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 text-xs">
            <span aria-hidden className="flex size-5 items-center justify-center rounded-md border border-line-strong text-[11px] text-fg-muted">
              {index + 1}
            </span>
            <span>
              <span className="block text-[13px] text-fg">{stageLabels[stage]}</span>
              <span className="block break-words text-fg-muted">{details[stage]}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-fg-muted">Removed after {countLabel(saved.ttl_hours, "hour")} without a push or preview action.</p>
    </div>
  );
}

function WaitingBranches({
  waiting,
  recipe,
  used,
}: {
  waiting: import("../api/previews").PreviewList["waiting"];
  recipe: RecipeView | undefined;
  used: number;
}) {
  if (waiting.length === 0) return null;
  const limit = recipe?.saved ? recipe.recipe.max_previews : 0;
  return (
    <div className="border-b border-line p-4">
      <Notice tone="warn" title={`Branches waiting for a preview${limit > 0 ? ` · ${used} of ${limit} previews in use` : ""}`}>
        <ul className="space-y-0.5">
          {waiting.map((branch) => (
            <li key={`${branch.repository_id}:${branch.branch}`}>
              <span className="break-all font-mono text-xs text-fg">{branch.branch}</span> · {branch.reason}
            </li>
          ))}
        </ul>
      </Notice>
    </div>
  );
}

function branchUnavailable(data: RecipeView | undefined) {
  // Mirrors the server's guard: branch previews need an enabled saved recipe with a repository. CI-only recipes have none.
  return data !== undefined && (!data.saved || !data.recipe.enabled || data.recipe.repositories.length === 0);
}
