import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import { parseResourceSearch } from "../lib/resource-health";
import { DashboardPage } from "./dashboard";
import { ProjectsPage } from "./projects";
import { WorkloadsPage } from "./workloads";

vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));
vi.mock("../lib/session", () => ({ useSession: () => ({ permissions: [], teams: [] }) }));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function renderDashboard(path = "/dashboard") {
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  const projects = ["Finance", "Docs"].map((id) => ({ id, name: id, permissions: [], environments: [] }));
  const resources = ["failed", "interrupted", "failed", "succeeded"].map((state, i) => ({
    id: String(i),
    name: ["billing", "wiki", "preview", "store"][i],
    kind: "service",
    project_id: i % 2 === 0 ? "Finance" : "Docs",
    node_id: "node",
    node: "Node",
    preview: i === 2,
    deployed: true,
    permissions: i === 1 ? ["read"] : ["operate"],
    last_operation: { id: "op" + i, action: "deploy", state, created_at: "2026-12-12T12:00:00Z" },
  }));
  vi.mocked(request).mockImplementation((method, path, body) => {
    if (path === "/api/pins") {
      const pinned = method === "PUT" && (body as { pinned: boolean }).pinned;
      return Promise.resolve({ items: pinned ? [{ kind: "project", id: "Finance" }] : [] });
    }
    if (path === "/api/projects") return Promise.resolve(projects);
    if (path === "/api/workloads") return Promise.resolve(resources);
    if (path === "/api/onboarding") return Promise.resolve({ complete: true, dismissed: true, steps: [] });
    if (path === "/api/activity") return Promise.resolve({ items: [] });
    if (path === "/api/operations") return Promise.resolve([]);
    if (path === "/api/workloads/0/configuration-diff") return Promise.resolve({ has_baseline: true, operation_id: "op1", revision: "", fields: [], diffs: [] });
    if (path === "/api/nodes") return Promise.resolve([]);
    throw new Error(`Unexpected request ${method} ${path}`);
  });
  const root = createRootRoute({ component: Outlet });
  const app = createRoute({ getParentRoute: () => root, id: "app", component: Outlet });
  const dashboard = createRoute({ getParentRoute: () => app, path: "/dashboard", component: DashboardPage });
  const resourcesRoute = createRoute({ getParentRoute: () => app, path: "/resources", component: WorkloadsPage, validateSearch: parseResourceSearch });
  const directory = createRoute({getParentRoute: () => app, path: "/projects", component: ProjectsPage});
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([dashboard, resourcesRoute, directory])]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  if (path === "/dashboard") await screen.findByText("billing");
}

it("filters across projects and carries the selection into All resources until reset", async () => {
  await renderDashboard();
  expect(screen.getByText("wiki")).toBeInTheDocument();
  expect(screen.queryByText("store")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
  expect(screen.getByText("store")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Interrupted" }));
  expect(screen.queryByText("billing")).toBeNull();
  fireEvent.click(screen.getByText("Open in All resources"));
  expect(await screen.findByText("Status: Interrupted")).toBeInTheDocument();
  expect(screen.getByText("wiki")).toBeInTheDocument();
  expect(screen.queryByText("billing")).toBeNull();
  fireEvent.click(screen.getByText("Reset filters"));
  expect(await screen.findByText("store")).toBeInTheDocument();
});

it("offers redeploy only on an operable non-preview resource and asks for confirmation", async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  await renderDashboard();
  fireEvent.click(screen.getByRole("button", { name: "Redeploy" }));
  const dialog = screen.getByRole("dialog", { name: "Redeploy billing?" });
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "Redeploy" })).toBeEnabled());
  expect(request).toHaveBeenCalledWith("GET", "/api/workloads/0/configuration-diff", undefined, expect.anything());
  expect(vi.mocked(request).mock.calls.some(([method]) => method === "POST")).toBe(false);
});

it("filters pinned projects and shows matching resources with their project", async () => {
  await renderDashboard("/projects");
  const pin = await screen.findByRole("button", { name: "Pin Finance" });
  await waitFor(() => expect(pin).toBeEnabled());
  fireEvent.click(pin);
  await screen.findByRole("button", { name: "Pin Finance", pressed: true });
  fireEvent.click(screen.getByRole("button", { name: "Pinned" }));
  expect(screen.queryByText("Docs")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), {target:{value:"bill"}});
  expect(screen.getByRole("link", {name:"Project / billing"})).toHaveAttribute("href", "/resources/0");
  fireEvent.click(screen.getByRole("button", { name: "Pin Finance" }));
  expect(await screen.findByText("No matching projects")).toBeInTheDocument();
});
