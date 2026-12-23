import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import type { Pin } from "../api/organization";
import type { WorkloadSummary } from "../api/types";
import { ProjectsPage } from "./projects";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a href="#link" className={className}>
      {children}
    </a>
  ),
  useNavigate: () => () => undefined,
}));
vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));
afterEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

const permissions = ["read", "operate", "edit"];
const project = (id: string, name: string) => ({ id, name, permissions, environments: [{ id: `${id}-prod`, name: "production", permissions }] });

function resource(id: string, projectId: string, state = "succeeded") {
  return {
    id,
    name: id,
    kind: "service",
    project_id: projectId,
    environment_id: `${projectId}-prod`,
    environment: "production",
    node: "node-1",
    deployed: true,
    last_operation: { id: `${id}-op`, action: "deploy", state },
  } as unknown as WorkloadSummary;
}

function serve(projects: ReturnType<typeof project>[], pins: Pin[] = [], workloads: WorkloadSummary[] = []) {
  let current = pins;
  vi.mocked(request).mockImplementation((method: string, path: string, body?: unknown) => {
    if (method === "PUT" && path === "/api/pins") {
      const pin = body as Pin & { pinned: boolean };
      current = pin.pinned ? [...current, { kind: pin.kind, id: pin.id }] : current.filter((item) => item.kind !== pin.kind || item.id !== pin.id);
      return Promise.resolve({ items: current });
    }
    if (path === "/api/pins") return Promise.resolve({ items: current });
    if (path === "/api/projects") return Promise.resolve(projects);
    if (path === "/api/workloads") return Promise.resolve(workloads);
    if (path === "/api/nodes") return Promise.resolve([]);
    if (path === "/api/session") return Promise.resolve({ user_id: "u", team_id: "t", teams: [], is_admin: false, permissions: [] });
    return Promise.reject(new Error(`unexpected ${method} ${path}`));
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ProjectsPage />
    </QueryClientProvider>,
  );
}

it("pins projects through the shared pins API and filters to them", async () => {
  serve([project("a", "Docs"), project("b", "Finance")], [{ kind: "workload", id: "b" }]);
  const pin = await screen.findByRole("button", { name: "Pin Finance" });
  await waitFor(() => expect(pin).toBeEnabled());
  expect(pin).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(pin);
  await waitFor(() => expect(request).toHaveBeenCalledWith("PUT", "/api/pins", { kind: "project", id: "b", pinned: true }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Pin Finance" })).toHaveAttribute("aria-pressed", "true"));
  expect(localStorage.getItem("cove.projects.u.t")).toBeNull();

  const list = screen.getByRole("list", { name: "Projects" });
  expect(within(list).getAllByRole("button", { name: /^Pin / })[0]).toHaveAccessibleName("Pin Finance");

  fireEvent.click(screen.getByRole("combobox", { name: "Show" }));
  fireEvent.click(await screen.findByRole("option", { name: "Pinned" }));
  expect(screen.getByText("1 of 2 projects")).toBeInTheDocument();
  expect(within(list).getByText("Finance")).toBeInTheDocument();
  expect(within(list).queryByText("Docs")).toBeNull();
});

it("pages long project directories and returns to the first page when the search changes", async () => {
  serve(Array.from({ length: 23 }, (_, index) => project(`p${index}`, `Project ${String(index).padStart(2, "0")}`)));
  const pages = await screen.findByRole("navigation", { name: "Project pages" });
  expect(within(pages).getByText("Showing 1-20 of 23 projects")).toBeInTheDocument();
  fireEvent.click(within(pages).getByRole("button", { name: "Next" }));
  expect(screen.getByText("Project 22")).toBeInTheDocument();
  expect(screen.queryByText("Project 00")).toBeNull();

  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Project 0" } });
  expect(screen.getByText("Project 00")).toBeInTheDocument();
  expect(screen.queryByRole("navigation", { name: "Project pages" })).toBeNull();
});

it("says how many resources share the most urgent state and lists environments when a row is opened", async () => {
  serve([project("a", "Docs"), project("b", "Finance")], [], [resource("web", "a"), resource("api", "a", "failed"), resource("ledger", "b")]);
  expect(await screen.findByText("1 of 2 failed")).toBeInTheDocument();
  expect(screen.getByText("Deployed")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Inspect Docs" }));
  const environments = screen.getByRole("list", { name: "Environments in Docs" });
  expect(within(environments).getByText("production")).toBeInTheDocument();
  expect(within(environments).getByText("web, api")).toBeInTheDocument();
});

it("offers recently opened projects only when the directory spans several pages", async () => {
  localStorage.setItem("cove.projects.u.t.recent", JSON.stringify(["p22"]));
  serve(Array.from({ length: 23 }, (_, index) => project(`p${index}`, `Project ${String(index).padStart(2, "0")}`)));
  await screen.findByRole("navigation", { name: "Project pages" });
  expect(screen.getByText("Recently opened")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Project 22" })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Project 1" } });
  expect(screen.queryByText("Recently opened")).toBeNull();
});
