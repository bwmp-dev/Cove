import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import { previewKeys, type EnvironmentPreview, type PreviewList, type PreviewPlan, type PreviewResource, type RecipeView } from "../api/previews";
import type { Project } from "../api/projects";
import type { Permission } from "../api/types";
import { lifecycleSteps } from "../components/PreviewLifecycle";
import { editWithoutSecrets, secretsWithoutEdit } from "../test/permissions";
import { PreviewStatus, ProjectPreviews } from "./project-previews";

vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({ useParams: () => ({ projectId: "p" }) }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  useBlocker: () => ({ status: "idle" }),
}));
beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); disconnect = vi.fn(); }));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

// Fixtures only; the revision and digests are made up.
const revision = "0123456789abcdef0123456789abcdef01234567";
const digest = `registry.example.test/team/web@sha256:${"a".repeat(64)}`;
const project: Project = { id: "p", name: "Shop", permissions: ["read", "operate", "edit"], environments: [{ id: "prod", name: "Production", permissions: ["edit"] }] };

const plan: PreviewPlan = {
  blocked: false,
  dns: "",
  example_hostnames: [],
  repositories: [],
  resources: [{ id: "web", name: "web", kind: "service", included: true, follows_branch: false, source_kind: "compose", services: [], volumes: [], variables: [], dependencies: [], routes: [], blockers: [], notes: [] }],
};

const view: RecipeView = {
  saved: true,
  recipe: { enabled: false, base_environment_id: "prod", branch_pattern: "staging/*", repositories: [], domain_template: "", access: "private", ttl_hours: 72, max_previews: 3, require_approval: true, resources: {} },
  plan,
};

const baseResource: PreviewResource = {
  base_id: "web",
  resource_id: "pw",
  name: "web",
  kind: "service",
  source: "ci",
  revision,
  baseline_revision: "",
  baseline_release: "r1",
  baseline_deployed_at: null,
  deployed: true,
  data_state: "none",
  snapshot_at: null,
  data_report: null,
  routes: [],
  published: false,
  operation: "",
  ci_images: { web: digest, worker: `registry.example.test/team/worker@sha256:${"b".repeat(64)}` },
};

const preview: EnvironmentPreview = {
  id: "pv1",
  project_id: "p",
  environment_id: "env1",
  base_environment_id: "prod",
  suffix: "pr-42",
  slug: "pr-42",
  state: "ready",
  stage: "ready",
  detail: "",
  pinned: false,
  access: "public",
  delete_reason: "",
  ci: true,
  last_activity_at: "2026-11-24T00:00:00Z",
  expires_at: null,
  created_at: "2026-11-24T00:00:00Z",
  branches: [],
  permissions: ["read"],
  resources: [baseResource, { ...baseResource, base_id: "api", resource_id: "pa", name: "api", source: "baseline", revision: "fedcba9876543210fedcba9876543210fedcba98", ci_images: undefined }],
};

const images = { configuration: null, resources: [], endpoint: "/hooks/preview-images/p", can_manage: true, setup_reason: "Enable the preview recipe first.", max_resources: 16, max_preview_keys: 1024, max_deliveries: 4096, used_preview_keys: 0, retained_deliveries: 0 };

function serve() {
  vi.mocked(request).mockImplementation((method: string, path: string) => {
    if (method === "PUT") return Promise.resolve({ ok: true });
    if (path === "/api/projects") return Promise.resolve([project]);
    if (path === "/api/projects/p/environment-previews") return Promise.resolve({ previews: [preview], waiting: [] });
    if (path === "/api/projects/p/preview-images") return Promise.resolve(images);
    if (path.startsWith("/api/projects/p/preview-recipe")) return Promise.resolve(view);
    if (path === "/api/environment-previews/pv1") return Promise.resolve(preview);
    return Promise.reject(new Error(`unexpected ${method} ${path}`));
  });
}

function renderWithClient(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
  return client;
}

const reads = (target: string) => vi.mocked(request).mock.calls.filter(([method, path]) => method === "GET" && path === target).length;
const imageReads = () => vi.mocked(request).mock.calls.filter(([method, path]) => method === "GET" && path === "/api/projects/p/preview-images").length;

it("labels CI previews and keeps the branch guard on manual creation", async () => {
  serve();
  renderWithClient(<ProjectPreviews />);
  const running = await screen.findByRole("region", { name: "Running · removed soonest first" });
  expect(within(running).getByText("CI-built images")).toBeInTheDocument();
  expect(screen.getByText(/Previews are turned off in the recipe/)).toBeInTheDocument();
  expect(screen.getByText(/repository branches and CI image submissions each create or update an isolated preview/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Submit|Deploy/ })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "New preview" }));
  const dialog = screen.getByRole("dialog", { name: "New preview" });
  expect(await within(dialog).findByText("Branch previews are not set up")).toBeInTheDocument();
  expect(dialog).toHaveTextContent("needs an enabled, saved recipe with at least one selected repository");
  fireEvent.change(within(dialog).getByLabelText("Branch"), { target: { value: "checkout" } });
  expect(within(dialog).getByRole("button", { name: "Create preview" })).toBeDisabled();
});

it("saves an enabled recipe without repositories and rechecks the CI image scope", async () => {
  serve();
  renderWithClient(<ProjectPreviews />);
  await screen.findByRole("region", { name: "Running · removed soonest first" });
  expect(imageReads()).toBe(0);
  fireEvent.click(screen.getByRole("button", { name: "Recipe" }));
  expect(await screen.findByText(/Previews can still come from CI-built images/)).toBeInTheDocument();
  await waitFor(() => expect(imageReads()).toBe(1));
  fireEvent.click(screen.getByRole("switch", { name: "Create previews" }));
  fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("PUT", "/api/projects/p/preview-recipe", expect.objectContaining({ enabled: true, repositories: [] })));
  await waitFor(() => expect(imageReads()).toBe(2));
});

it("shows the CI revision and each service's immutable image on a CI preview", async () => {
  serve();
  renderWithClient(<PreviewStatus previewId="pv1" />);
  expect(await screen.findByText("Source")).toBeInTheDocument();
  expect(screen.queryByText("Branches")).not.toBeInTheDocument();
  const table = screen.getByRole("table");
  expect(within(table).getAllByText(revision).length).toBeGreaterThan(0);
  expect(within(table).getAllByText(digest, { exact: false }).length).toBeGreaterThan(0);
  expect(table).toHaveTextContent(`b`.repeat(64));
  expect(within(table).getAllByText(/^Production/).length).toBeGreaterThan(0);
});

it("refreshes the project hierarchy only when polling shows a preview environment appear or go away", async () => {
  serve();
  let list: PreviewList | Error = { previews: [{ ...preview, state: "creating", stage: "deploy", environment_id: "" }], waiting: [] };
  const base = vi.mocked(request).getMockImplementation()!;
  vi.mocked(request).mockImplementation((method: string, path: string, ...rest: unknown[]) => {
    if (path === "/api/projects/p/environment-previews") return list instanceof Error ? Promise.reject(list) : Promise.resolve(list);
    return base(method, path, ...rest);
  });
  const client = renderWithClient(<ProjectPreviews />);
  await screen.findByRole("region", { name: "Creating" });
  const poll = async (next: PreviewList | Error) => {
    list = next;
    await client.refetchQueries({ queryKey: previewKeys.list("p") });
  };
  const projectReads = reads("/api/projects");

  await poll({ previews: [{ ...preview, state: "creating", stage: "deploy", environment_id: "env1" }], waiting: [] });
  await waitFor(() => expect(reads("/api/projects")).toBe(projectReads + 1));

  await poll({ previews: [{ ...preview, environment_id: "env1", last_activity_at: "2026-11-24T01:00:00Z" }], waiting: [] });
  await poll({ previews: [{ ...preview, state: "deleting", stage: "remove", environment_id: "env1" }], waiting: [] });
  await poll(new Error("temporarily unavailable"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(reads("/api/projects")).toBe(projectReads + 1);

  await poll({ previews: [], waiting: [] });
  expect(await screen.findByText(/No previews yet/)).toBeInTheDocument();
  await waitFor(() => expect(reads("/api/projects")).toBe(projectReads + 2));
  await poll({ previews: [], waiting: [] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(reads("/api/projects")).toBe(projectReads + 2);
});

const branchResource: PreviewResource = {
  base_id: "w1", resource_id: "pw1", name: "web", kind: "service", source: "branch", revision: "4f1c2e9a", baseline_revision: "", baseline_release: "", baseline_deployed_at: null,
  deployed: true, data_state: "none", snapshot_at: null, data_report: null, routes: ["web-pr.example.test"], published: true, operation: "",
};

// Environment-preview views report the base environment's exact catalogue permissions.
function previewWith(permissions: Permission[]): EnvironmentPreview {
  return {
    id: "pv", project_id: "p", environment_id: "pv-env", base_environment_id: "prod", suffix: "demo", slug: "demo", state: "ready", stage: "ready", detail: "", pinned: false, access: "private",
    delete_reason: "", ci: false, last_activity_at: "2026-11-22T10:00:00Z", expires_at: null, created_at: "2026-11-22T09:00:00Z", branches: [], resources: [branchResource], permissions,
  };
}

function renderCredentials(permissions: Permission[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(request).mockImplementation((method: string, path: string) => {
    if (path === "/api/environment-previews/pv") return Promise.resolve(previewWith(permissions));
    if (path === "/api/environment-previews/pv/credentials") return Promise.resolve({ username: "preview", password: "pr3view-secret" });
    return Promise.reject(new Error(`unexpected ${method} ${path}`));
  });
  render(
    <QueryClientProvider client={client}>
      <PreviewStatus previewId="pv" />
    </QueryClientProvider>,
  );
  return client;
}

it("does not offer credentials to a base-environment editor without read_secrets", async () => {
  renderCredentials(editWithoutSecrets);
  expect(await screen.findByText(/Ask someone who can read secrets in the base environment/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Show credentials" })).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalledWith("GET", "/api/environment-previews/pv/credentials");
});

it("reveals credentials on request to read_secrets without edit and keeps them out of the query cache", async () => {
  const user = userEvent.setup();
  const client = renderCredentials(secretsWithoutEdit);
  await user.click(await screen.findByRole("button", { name: "Show credentials" }));
  expect(await screen.findByText("pr3view-secret")).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith("GET", "/api/environment-previews/pv/credentials");
  expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data))).not.toContain("pr3view-secret");
  await user.click(screen.getByRole("button", { name: "Hide" }));
  expect(screen.queryByText("pr3view-secret")).not.toBeInTheDocument();
});

const lifecyclePermissions = ["read", "operate", "edit"] as const;
const lifecyclePreview = (id: string, slug: string, state: EnvironmentPreview["state"], stage: EnvironmentPreview["stage"], expires: string | null): EnvironmentPreview => ({
  id, project_id: "p", environment_id: `env-${id}`, base_environment_id: "prod", suffix: slug, slug, state, stage, detail: state === "failed" ? "Copy of ledger-db failed" : "", pinned: expires === null,
  access: "private", delete_reason: "", last_activity_at: "2026-12-20T00:00:00Z", expires_at: expires, created_at: "2026-12-19T00:00:00Z",
  branches: [{ repository_id: 1, repository: "finance/billing-api", branch: `feat/${slug}`, head: "3f2a91c0", checked_at: null }], resources: [], permissions: [...lifecyclePermissions], ci: false,
});

const lifecyclePreviews = [
  lifecyclePreview("1", "invoice-pdf", "ready", "ready", "2026-12-26T00:00:00Z"),
  lifecyclePreview("2", "audit-export", "ready", "ready", null),
  lifecyclePreview("3", "fx-cache", "failed", "deploy", "2026-12-22T00:00:00Z"),
  lifecyclePreview("4", "tax-rules", "creating", "data", "2026-12-27T00:00:00Z"),
];

function renderLifecyclePage() {
  vi.mocked(request).mockImplementation((_method: string, path: string) => {
    if (path === "/api/projects") return Promise.resolve([{ id: "p", name: "Finance", permissions: [...lifecyclePermissions], environments: [] }]);
    if (path === "/api/projects/p/environment-previews") return Promise.resolve({ previews: lifecyclePreviews, waiting: [] });
    if (path === "/api/projects/p/preview-images") return Promise.resolve(images);
    if (path === "/api/projects/p/preview-recipe") {
      return Promise.resolve({
        saved: true,
        plan: { ...plan, resources: [{ ...plan.resources[0]!, id: "r", name: "ledger-db", database: { engine: "postgresql", service: "db", name: "ledger", mode: "copy", supported: true } }] },
        recipe: { enabled: true, base_environment_id: "prod", branch_pattern: "feat/*", repositories: [1, 2], domain_template: "{resource}-{preview}.preview.test", access: "private", ttl_hours: 144, max_previews: 4, require_approval: true, resources: {} },
      });
    }
    if (path.startsWith("/api/environment-previews/")) return Promise.resolve(lifecyclePreviews.find((item) => path.endsWith(item.id)));
    return Promise.reject(new Error(`unexpected ${path}`));
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ProjectPreviews />
    </QueryClientProvider>,
  );
}

it("marks the stage a preview reached and where it failed", () => {
  expect(lifecycleSteps({ state: "creating", stage: "data" }).map((step) => step.state)).toEqual(["done", "done", "current", "upcoming", "upcoming", "upcoming", "upcoming"]);
  expect(lifecycleSteps({ state: "failed", stage: "deploy" })[4]!.state).toBe("failed");
  expect(lifecycleSteps({ state: "ready", stage: "ready" }).every((step) => step.state === "done")).toBe(true);
});

it("groups previews by lifecycle, opens the inspector and guides a new request at capacity", async () => {
  renderLifecyclePage();
  const needsAction = await screen.findByRole("region", { name: "Needs action" });
  expect(within(needsAction).getByText("fx-cache")).toBeInTheDocument();
  const running = screen.getByRole("region", { name: "Running · removed soonest first" });
  const text = running.textContent ?? "";
  expect(text.indexOf("invoice-pdf")).toBeLessThan(text.indexOf("audit-export"));
  expect(await screen.findByText(/feat\/\* in 2 repositories · private · approval required · 4 of 4 in use/)).toBeInTheDocument();

  fireEvent.click(within(running).getByRole("button", { name: "invoice-pdf" }));
  const inspector = await screen.findByRole("dialog", { name: "Preview invoice-pdf", hidden: true });
  expect(within(inspector).getByRole("list", { name: "Preview lifecycle", hidden: true })).toBeInTheDocument();
  fireEvent.click(within(inspector).getAllByRole("button", { name: "Close", hidden: true })[0]!);

  fireEvent.click(screen.getByRole("button", { name: "New preview" }));
  const dialog = await screen.findByRole("dialog", { name: "New preview", hidden: true });
  fireEvent.change(within(dialog).getByLabelText("Branch", { selector: "input" }), { target: { value: "checkout" } });
  expect(within(dialog).getByText("Skipped: you approve by creating it")).toBeInTheDocument();
  expect(within(dialog).getByText(/ledger-db: copied from production/)).toBeInTheDocument();
  expect(within(dialog).getByText("{resource}-checkout.preview.test, password protected")).toBeInTheDocument();
  expect(within(dialog).getByText("No preview slot is free")).toBeInTheDocument();
  expect(within(dialog).getByText(/feat\/checkout waits until a preview is removed/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Recipe" }));
  expect(await screen.findByRole("button", { name: "Save recipe" })).toBeInTheDocument();
});
