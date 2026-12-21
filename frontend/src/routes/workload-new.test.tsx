import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, request } from "../api/client";
import type { ResourceDraft, TemplateCatalogue } from "../api/templates";
import type { Node, Route } from "../api/types";
import { templateEntry } from "../test/templates";
import { NewWorkloadPage } from "./workload-new";

vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); disconnect = vi.fn(); }));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const secret = "f".repeat(64);
const defaultNodes: Node[] = [
  { id: "n1", name: "edge-01", address: "10.0.0.2", port: 22, state: "ready", capabilities: null, mode: "ssh", last_checked_at: null },
  { id: "n2", name: "ops-01", address: "10.0.0.3", port: 22, state: "ssh_verified", capabilities: null, mode: "ssh", last_checked_at: null },
];
const projects = [{ id: "p1", name: "Finance", permissions: ["read", "operate", "edit"], environments: [{ id: "e1", name: "production", permissions: ["read", "operate", "edit"] }] }];
const engines = {
  engines: [
    { engine: "postgresql", name: "PostgreSQL", version: "18.7-alpine", versions: ["18.7-alpine", "17.12-alpine"], version_details: [{ version: "17.12-alpine", image: "postgres:17.12-alpine", variant: "" }], image: "postgres:18.7-alpine", service: "postgres", port: 5432, template_id: "postgres", template_revision: "rev-1", logical_backup: true, minimum: { cpus: 0.5, memory_mb: 256, disk_mb: 1024 } },
    { engine: "redis", name: "Redis", version: "8.10.3-alpine", versions: ["8.10.3-alpine"], image: "redis:8.10.3-alpine", service: "redis", port: 6379, template_id: "redis", template_revision: "rev-1", logical_backup: false },
  ],
};
const grafanaCompose = "services:\n  grafana:\n    image: grafana/grafana:13.3.1\n    volumes:\n      - data:/var/lib/grafana\nvolumes:\n  data: {}\n";
const draft: ResourceDraft = {
  name: "grafana",
  compose: grafanaCompose,
  environment: { ADMIN_PASSWORD: secret, APP_URL: "https://metrics.example.com" },
  routes: [{ domain: "metrics.example.com", service: "grafana", port: 3000 }],
  file_secrets: [{ name: "admin", variable: "ADMIN_PASSWORD", services: ["grafana"], build_services: [] }],
};

function catalogue(revision = "rev-1"): TemplateCatalogue {
  return {
    schema_version: 1,
    can_manage_team: false,
    templates: [
      templateEntry(
        {
          id: "grafana",
          name: "Grafana",
          category: "Observability",
          description: "Metrics and dashboards.",
          images: { grafana: "grafana/grafana:13.3.1" },
          compose: grafanaCompose,
          variables: [{ key: "ADMIN_PASSWORD", label: "Admin Password", type: "secret", default: "", required: true, generated: true }],
          web: { route: true, service: "grafana", port: 3000, url_variable: "APP_URL" },
          minimum: { cpus: 0.25, memory_mb: 512, disk_mb: 1024 },
        },
        { revision },
      ),
      templateEntry({ id: "dozzle", name: "Dozzle", category: "Observability", capabilities: ["docker_socket"], web: { route: false, service: "dozzle", port: 8080, url_variable: "" } }),
      templateEntry({ id: "edge", name: "Edge proxy", category: "Networking" }),
    ],
  };
}

type Handler = (body: unknown) => Promise<unknown>;

interface Handlers {
  nodes?: Node[];
  templates?: () => Promise<unknown>;
  draft?: Handler;
  create?: Handler;
  other?: (method: string, path: string, body: unknown) => Promise<unknown> | undefined;
}

function renderWizard(handlers: Handlers = {}) {
  vi.mocked(request).mockImplementation((method, path, body) => {
    const handled = handlers.other?.(method, path, body);
    if (handled) return handled;
    if (method === "GET" && path === "/api/nodes") return Promise.resolve(handlers.nodes ?? defaultNodes);
    if (method === "GET" && path === "/api/projects") return Promise.resolve(projects);
    if (method === "GET" && path === "/api/templates") return (handlers.templates ?? (() => Promise.resolve(catalogue())))();
    if (method === "GET" && path === "/api/database-engines") return Promise.resolve(engines);
    if (method === "POST" && path === "/api/templates/draft") return (handlers.draft ?? (() => Promise.resolve(draft)))(body);
    if (method === "POST" && path === "/api/workloads") return (handlers.create ?? (() => Promise.resolve({ id: "w1" })))(body);
    return Promise.reject(new Error(`unexpected ${method} ${path}`));
  });
  const root = createRootRoute({ component: Outlet });
  const app = createRoute({ getParentRoute: () => root, id: "app", component: Outlet });
  const page = createRoute({
    getParentRoute: () => app,
    path: "/resources/new",
    validateSearch: (search: Record<string, unknown>): { project?: string; environment?: string } => ({
      project: typeof search.project === "string" ? search.project : undefined,
      environment: typeof search.environment === "string" ? search.environment : undefined,
    }),
    component: NewWorkloadPage,
  });
  const created = createRoute({ getParentRoute: () => app, path: "/resources/$resourceId", component: () => <h1>Created resource</h1> });
  const list = createRoute({ getParentRoute: () => app, path: "/resources", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([page, created, list])]),
    history: createMemoryHistory({ initialEntries: ["/resources/new?project=p1&environment=e1"] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { client };
}

const calls = (path: string) => vi.mocked(request).mock.calls.filter(([method, url]) => method === "POST" && url === path);
const next = () => fireEvent.click(screen.getByRole("button", { name: /^(Continue|Create resource)/ }));

async function chooseGrafana() {
  fireEvent.click(await screen.findByRole("button", { name: /Grafana/ }));
  next();
  await screen.findByRole("heading", { name: "Configure Grafana" });
}

it("creates a template resource through the four steps without exposing generated secrets", async () => {
  const { client } = renderWizard();
  expect(await screen.findByRole("heading", { name: "What do you want to create?" })).toBeInTheDocument();
  expect(screen.getByText("Step 1 of 4")).toBeInTheDocument();
  next();
  expect(await screen.findByText("Choose a template to continue.")).toBeInTheDocument();
  await chooseGrafana();
  expect(screen.getByLabelText(/Admin Password/)).toHaveAttribute("type", "password");
  next();
  expect(await screen.findByText(/Enter the hostname/)).toBeInTheDocument();
  expect(calls("/api/templates/draft")).toHaveLength(0);
  fireEvent.change(screen.getByLabelText("Hostname"), { target: { value: "metrics.example.com" } });
  next();

  expect(await screen.findByRole("heading", { name: "Place the resource" })).toBeInTheDocument();
  expect(calls("/api/templates/draft")[0]?.[2]).toEqual({ origin: "builtin", repository_id: "", id: "grafana", revision: "rev-1", values: {}, hostname: "metrics.example.com", acknowledge_host_access: false });
  expect(screen.getByLabelText("Name")).toHaveValue("grafana");
  expect(screen.getByRole("radio", { name: /ops-01/ })).toBeDisabled();
  expect(screen.getByText(/Needs 0.25 CPU/)).toBeInTheDocument();
  next();
  expect(await screen.findByText("Choose a ready node.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: /edge-01/ }));
  next();

  expect(await screen.findByRole("heading", { name: "Review and save" })).toBeInTheDocument();
  expect(screen.getByText("Finance / production")).toBeInTheDocument();
  expect(screen.getByText("Generated, hidden")).toBeInTheDocument();
  expect(screen.getByText("7 lines · 1 service · 1 volume")).toBeInTheDocument();
  expect(screen.getByText("Point metrics.example.com at edge-01")).toBeInTheDocument();
  expect(screen.queryByText(secret)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show Compose" }));
  const preview = screen.getByRole("region", { name: "Compose file" });
  expect(within(preview).getByText(/image: grafana\/grafana:13.3.1/)).toBeInTheDocument();
  expect(screen.getByText("From metrics.example.com")).toBeInTheDocument();
  expect(screen.queryByText("Before the first deploy")).not.toBeInTheDocument();

  next();
  expect(await screen.findByRole("heading", { name: "Created resource" })).toBeInTheDocument();
  expect(calls("/api/workloads")[0]?.[2]).toMatchObject({
    name: "grafana",
    node_id: "n1",
    kind: "service",
    project_id: "p1",
    environment_id: "e1",
    compose: grafanaCompose,
    environment: draft.environment,
    routes: draft.routes,
    file_secrets: draft.file_secrets,
  });
  expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data))).not.toContain(secret);
  expect(client.getMutationCache().getAll().every((mutation) => mutation.options.gcTime === 0)).toBe(true);
});

it("keeps the prepared draft when going back without changes and prepares again after an edit", async () => {
  renderWizard();
  await chooseGrafana();
  fireEvent.change(screen.getByLabelText("Hostname"), { target: { value: "metrics.example.com" } });
  next();
  await screen.findByRole("heading", { name: "Place the resource" });
  fireEvent.click(screen.getByRole("button", { name: "Configure, completed" }));
  expect(screen.getByLabelText("Hostname")).toHaveValue("metrics.example.com");
  next();
  await screen.findByRole("heading", { name: "Place the resource" });
  expect(calls("/api/templates/draft")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  fireEvent.change(screen.getByLabelText("Hostname"), { target: { value: "grafana.example.com" } });
  next();
  await screen.findByRole("heading", { name: "Place the resource" });
  expect(calls("/api/templates/draft")[1]?.[2]).toMatchObject({ hostname: "grafana.example.com" });
});

it("requires a host access acknowledgement before preparing the template", async () => {
  renderWizard();
  fireEvent.click(await screen.findByRole("button", { name: /Dozzle/ }));
  next();
  expect(await screen.findByText(/No public route: dozzle listens on port 8080/)).toBeInTheDocument();
  next();
  expect(await screen.findByText(/Confirm that you reviewed the host access/)).toBeInTheDocument();
  expect(calls("/api/templates/draft")).toHaveLength(0);
  fireEvent.click(screen.getByRole("checkbox", { name: /I reviewed this host access/ }));
  next();
  await waitFor(() => expect(calls("/api/templates/draft")).toHaveLength(1));
  expect(calls("/api/templates/draft")[0]?.[2]).toMatchObject({ id: "dozzle", acknowledge_host_access: true });
});

it("reloads the catalogue when the template revision changed and prepares the new revision next time", async () => {
  let revision = "rev-1";
  let attempts = 0;
  renderWizard({
    templates: () => Promise.resolve(catalogue(revision)),
    draft: () => {
      attempts += 1;
      if (attempts === 1) {
        revision = "rev-2";
        return Promise.reject(new ApiError(409, "Template revision changed; review it again"));
      }
      return Promise.resolve(draft);
    },
  });
  await chooseGrafana();
  fireEvent.change(screen.getByLabelText("Hostname"), { target: { value: "metrics.example.com" } });
  next();
  expect(await screen.findByText("This template changed")).toBeInTheDocument();
  await waitFor(() => expect(vi.mocked(request).mock.calls.filter(([method, path]) => method === "GET" && path === "/api/templates")).toHaveLength(2));
  next();
  await screen.findByRole("heading", { name: "Place the resource" });
  expect(calls("/api/templates/draft")[1]?.[2]).toMatchObject({ revision: "rev-2" });
});

it("creates a managed database with the pinned catalogue revision", async () => {
  renderWizard();
  fireEvent.click(await screen.findByRole("radio", { name: /Managed database/ }));
  next();
  fireEvent.click(await screen.findByRole("radio", { name: /PostgreSQL/ }));
  fireEvent.click(screen.getByRole("radio", { name: /17\.12-alpine/ }));
  next();
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "orders" } });
  fireEvent.click(screen.getByRole("radio", { name: /edge-01/ }));
  next();
  expect(await screen.findByText("postgres:17.12-alpine")).toBeInTheDocument();
  expect(screen.getByText("Starts private")).toBeInTheDocument();
  next();
  await screen.findByRole("heading", { name: "Created resource" });
  expect(calls("/api/workloads")[0]?.[2]).toEqual({
    name: "orders",
    node_id: "n1",
    project_id: "p1",
    environment_id: "e1",
    kind: "database",
    database: { engine: "postgresql", version: "17.12-alpine", template_revision: "rev-1" },
  });
});

it("reloads the engine list when the pinned database revision is stale", async () => {
  renderWizard({ create: () => Promise.reject(new ApiError(409, "Database template changed; select its current pinned version")) });
  fireEvent.click(await screen.findByRole("radio", { name: /Managed database/ }));
  next();
  fireEvent.click(await screen.findByRole("radio", { name: /Redis/ }));
  expect(screen.queryByRole("group", { name: "Version" })).not.toBeInTheDocument();
  next();
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "cache" } });
  fireEvent.click(screen.getByRole("radio", { name: /edge-01/ }));
  next();
  await screen.findByRole("heading", { name: "Review and save" });
  next();
  expect(await screen.findByText(/The engine list has been reloaded/)).toBeInTheDocument();
  await waitFor(() => expect(vi.mocked(request).mock.calls.filter(([, path]) => path === "/api/database-engines")).toHaveLength(2));
});

it("validates a custom Git resource on Configure and creates it", async () => {
  renderWizard();
  fireEvent.click(await screen.findByRole("radio", { name: /Custom Compose or Git/ }));
  next();
  await screen.findByRole("heading", { name: "Configure the Compose source" });
  next();
  expect(await screen.findByText("Enter a Compose file.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: /Git repository/ }));
  next();
  expect(await screen.findByText("Enter the repository URL.")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Repository URL"), { target: { value: "https://github.com/acme/app.git" } });
  next();
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "app" } });
  fireEvent.click(screen.getByRole("radio", { name: /edge-01/ }));
  next();
  expect(await screen.findByText("https://github.com/acme/app.git · main · compose.yaml")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Show Compose" })).not.toBeInTheDocument();
  next();
  await screen.findByRole("heading", { name: "Created resource" });
  expect(calls("/api/workloads")[0]?.[2]).toMatchObject({
    name: "app",
    node_id: "n1",
    kind: "service",
    compose: "",
    routes: [],
    project_id: "p1",
    environment_id: "e1",
    source: { repository: "https://github.com/acme/app.git", branch: "main", compose_path: "compose.yaml" },
  });
});

const secretCache = (client: QueryClient, secrets: string[]) => {
  const mutations = client.getMutationCache().getAll();
  expect(mutations.length).toBeGreaterThan(0);
  const state = JSON.stringify(mutations.map((mutation) => ({ variables: mutation.state.variables, data: mutation.state.data })));
  for (const value of secrets) expect(state).not.toContain(value);
};

async function chooseCustomGit() {
  fireEvent.click(await screen.findByRole("radio", { name: /Custom Compose or Git/ }));
  next();
  await screen.findByRole("heading", { name: "Configure the Compose source" });
  fireEvent.click(screen.getByRole("radio", { name: /Git repository/ }));
}

async function placeOn(name: string, node = /edge-01/) {
  const field = await screen.findByLabelText("Name");
  fireEvent.change(field, { target: { value: name } });
  fireEvent.click(screen.getByRole("radio", { name: node }));
  next();
}

it("keeps the source token out of the mutation cache while creating, after a rejection and on retry", async () => {
  const token = "source-token-secret";
  let rejectFirst: (error: unknown) => void = () => {};
  let attempts = 0;
  const { client } = renderWizard({
    create: () => {
      attempts += 1;
      return attempts === 1 ? new Promise((_, reject) => (rejectFirst = reject)) : Promise.resolve({ id: "w1" });
    },
  });
  await chooseCustomGit();
  fireEvent.change(screen.getByLabelText("Repository URL"), { target: { value: "https://git.example.com/team/web.git" } });
  fireEvent.change(screen.getByLabelText(/Access token/), { target: { value: token } });
  next();
  await placeOn("web");
  expect(await screen.findByText("Access token, stored encrypted")).toBeInTheDocument();
  expect(screen.queryByText(token)).not.toBeInTheDocument();

  next();
  await waitFor(() => expect(calls("/api/workloads")).toHaveLength(1));
  expect(calls("/api/workloads")[0]?.[2]).toMatchObject({ source: { repository: "https://git.example.com/team/web.git", branch: "main", compose_path: "compose.yaml", token } });
  secretCache(client, [token]);

  rejectFirst(new ApiError(400, "Compose rejected"));
  expect(await screen.findByText("Compose rejected")).toBeInTheDocument();
  secretCache(client, [token]);

  next();
  await screen.findByRole("heading", { name: "Created resource" });
  expect(calls("/api/workloads")).toHaveLength(2);
  expect(calls("/api/workloads")[1]?.[2]).toMatchObject({ source: { token } });
  // The mutation is collected once the wizard unmounts; nothing that remains holds the token.
  expect(JSON.stringify(client.getMutationCache().getAll().map((mutation) => mutation.state))).not.toContain(token);
});

it("creates a Git resource from a provider repository and reports a connection that failed after creating it", async () => {
  const user = userEvent.setup();
  const links: unknown[] = [];
  renderWizard({
    other: (method, path, body) => {
      if (path === "/api/git/connections") return Promise.resolve([{ id: 3, name: "Codeberg", kind: "gitea", url: "https://codeberg.org/api/v1", workspace: "", webhook_url: "https://cove.example/hooks/git/3" }]);
      if (path.endsWith("/repositories")) return Promise.resolve([{ id: 9, full_name: "acme/site", clone_url: "https://codeberg.org/acme/site.git", default_branch: "trunk", installation_id: 3 }]);
      if (path.endsWith("/branches")) return Promise.resolve([{ ref: "refs/heads/trunk" }]);
      if (method === "PUT" && path === "/api/workloads/w1/git-provider") {
        links.push(body);
        return Promise.reject(new ApiError(502, "Provider unavailable"));
      }
      return undefined;
    },
  });
  await chooseCustomGit();
  fireEvent.change(screen.getByLabelText("Repository URL"), { target: { value: "https://git.example.com/old.git" } });
  await user.click(screen.getByRole("radio", { name: /Git provider/ }));
  expect(screen.queryByLabelText("Repository URL")).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Access token/)).not.toBeInTheDocument();
  next();
  expect(await screen.findByText("Select a connection, repository and branch.")).toBeInTheDocument();

  await user.click(await screen.findByRole("combobox", { name: "Connection" }));
  await user.click(screen.getByRole("option", { name: "Codeberg (Gitea or Forgejo)" }));
  await user.click(await screen.findByRole("combobox", { name: "Repository" }));
  await user.click(screen.getByRole("option", { name: "acme/site" }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Branch" })).toBeEnabled());
  await user.click(screen.getByRole("switch", { name: "Deploy pushes automatically" }));
  next();
  await placeOn("site");
  expect(await screen.findByText("Git provider connection, saved after the resource · deploys manually")).toBeInTheDocument();
  next();

  expect(await screen.findByText("Resource created, but the Git provider was not connected")).toBeInTheDocument();
  expect(screen.getByText(/Provider unavailable/)).toBeInTheDocument();
  const input = calls("/api/workloads")[0]?.[2] as { source?: Record<string, unknown> };
  expect(input.source).toMatchObject({ repository: "https://codeberg.org/acme/site.git", branch: "trunk", compose_path: "compose.yaml" });
  expect(input.source).not.toHaveProperty("token");
  expect(links).toEqual([{ connection_id: 3, repository_id: 9, automatic: false, reporting: false, branch: "trunk", compose_path: "compose.yaml" }]);
  expect(screen.queryByRole("heading", { name: "Created resource" })).not.toBeInTheDocument();
});

const privateRoute = { domain: "app.lan.example.com", service: "web", port: 8080, policy: { visibility: "lan", listener: "office", certificate_source: "default", timeouts: { dial_seconds: 5 } } } satisfies Route;
const lanRoute = { domain: "app.lan.example.com", service: "web", port: 8080, policy: { visibility: "lan", listener: "office", certificate_source: "default" } } satisfies Route;
const tcpRoute = { protocol: "tcp", domain: "", service: "db", port: 5432, policy: { listener: "pg", visibility: "tailscale", ip_allow_list: ["100.64.0.0/10"] } } satisfies Route;
const udpRoute = { protocol: "udp", domain: "", service: "dns", port: 53, policy: { listener: "dns", visibility: "public", upstreams: [{ service: "dns2", port: 53 }] } } satisfies Route;

function routedNodes(routeProtocol: number): Node[] {
  return [{ ...defaultNodes[0]!, capabilities: { protocol: 1, os: "linux", arch: "amd64", docker: "", compose: "", ready: true, route_policies: true, route_protocol: routeProtocol } }];
}

async function placeEdgeTemplate() {
  fireEvent.click(await screen.findByRole("button", { name: /Edge proxy/ }));
  next();
  await screen.findByRole("heading", { name: "Configure Edge proxy" });
  next();
  await screen.findByRole("heading", { name: "Place the resource" });
}

it("creates template TCP and UDP routes as defined and keeps private HTTP routes private", async () => {
  renderWizard({ nodes: routedNodes(6), draft: () => Promise.resolve({ name: "edge", compose: "services:\n  web:\n    image: nginx:1.27\n", environment: {}, routes: [udpRoute, privateRoute, tcpRoute], file_secrets: [] }) });
  await placeEdgeTemplate();
  const raw = screen.getByRole("list", { name: "TCP and UDP routes from the template" });
  expect(within(raw).getByText(/^UDP · Public · listener dns/)).toBeInTheDocument();
  expect(within(raw).getByText(/^TCP · Tailscale only · listener pg/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: /edge-01/ }));
  next();
  await screen.findByRole("heading", { name: "Review and save" });
  expect(screen.getByText("Check TCP and UDP listeners")).toBeInTheDocument();
  expect(screen.getByText("app.lan.example.com → web:8080")).toBeInTheDocument();
  next();
  await screen.findByRole("heading", { name: "Created resource" });
  const routes = (calls("/api/workloads")[0]?.[2] as { routes: Route[] }).routes;
  expect(routes).toHaveLength(3);
  expect(routes).toContainEqual(privateRoute);
  expect(routes).toContainEqual(tcpRoute);
  expect(routes).toContainEqual(udpRoute);
});

it("reviews and saves edits to template HTTP routes without losing private visibility", async () => {
  renderWizard({ nodes: routedNodes(6), draft: () => Promise.resolve({ name: "edge", compose: "services:\n  web:\n    image: nginx:1.27\n", environment: {}, routes: [lanRoute], file_secrets: [] }) });
  await placeEdgeTemplate();
  fireEvent.click(screen.getByText("HTTP routes (1)"));
  fireEvent.change(screen.getByDisplayValue(lanRoute.domain), { target: { value: "new.lan.example.com" } });
  fireEvent.click(screen.getByRole("radio", { name: /edge-01/ }));
  next();
  await screen.findByRole("heading", { name: "Review and save" });
  expect(screen.getByText(/new\.lan\.example\.com.*web:8080/)).toBeInTheDocument();
  next();
  await screen.findByRole("heading", { name: "Created resource" });
  expect(calls("/api/workloads")[0]?.[2]).toMatchObject({ routes: [{ ...lanRoute, domain: "new.lan.example.com" }] });
});

it("blocks template TCP and UDP routes the chosen node cannot serve until they are removed", async () => {
  // Upstream timeouts need route protocol 6 as well, so this private route leaves them out.
  renderWizard({ nodes: routedNodes(5), draft: () => Promise.resolve({ name: "edge", compose: "services:\n  web:\n    image: nginx:1.27\n", environment: {}, routes: [udpRoute, lanRoute, tcpRoute], file_secrets: [] }) });
  await placeEdgeTemplate();
  fireEvent.click(screen.getByRole("radio", { name: /edge-01/ }));
  next();
  expect(await screen.findAllByText("TCP and UDP routes need a newer worker on this node. Upgrade it and verify the node again.")).toHaveLength(2);
  expect(screen.queryByRole("heading", { name: "Review and save" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Remove UDP route dns" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove TCP route pg" }));
  expect(screen.queryByRole("list", { name: "TCP and UDP routes from the template" })).not.toBeInTheDocument();
  next();
  await screen.findByRole("heading", { name: "Review and save" });
  next();
  await screen.findByRole("heading", { name: "Created resource" });
  expect((calls("/api/workloads")[0]?.[2] as { routes: Route[] }).routes).toEqual([lanRoute]);
});

it("lists template file secrets on review and sends them with the resource", async () => {
  renderWizard({
    draft: () => Promise.resolve({ name: "edge", compose: "services:\n  app:\n    image: example/app:1.2.3\n", environment: { RPC_SECRET: secret }, routes: [], file_secrets: [{ name: "rpc", variable: "RPC_SECRET", services: ["app"], build_services: [] }] }),
  });
  await placeEdgeTemplate();
  fireEvent.click(screen.getByRole("radio", { name: /edge-01/ }));
  next();
  await screen.findByRole("heading", { name: "Review and save" });
  expect(screen.getByText("Mounted as files")).toBeInTheDocument();
  expect(screen.queryByText(secret)).not.toBeInTheDocument();
  next();
  await screen.findByRole("heading", { name: "Created resource" });
  expect(calls("/api/workloads")[0]?.[2]).toMatchObject({ name: "edge", environment: { RPC_SECRET: secret }, file_secrets: [{ name: "rpc", variable: "RPC_SECRET", services: ["app"], build_services: [] }] });
});
