import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import { NodesPage } from "./nodes";

vi.mock("../api/client", async original => ({...await original<typeof import("../api/client")>(), request: vi.fn()}));
vi.mock("../lib/session", () => ({useSession: () => ({is_admin:false, teams:[]})}));
afterEach(() => {vi.clearAllMocks(); vi.unstubAllGlobals();});

it("filters nodes by resource and shows its placement without admin controls", async () => {
  vi.stubGlobal("scrollTo", vi.fn());
  vi.mocked(request).mockImplementation((method, path) => {
    if (path === "/api/nodes") return Promise.resolve(["ready", "unreachable"].map(state => ({
      id:state, name:"worker-" + state, mode:"ssh", address:"", state,
    })));
    if (path === "/api/workloads") return Promise.resolve([{id:"api", name:"billing", node_id:"ready", project_id:"finance"}]);
    if (path === "/api/projects") return Promise.resolve([{id:"finance", name:"Finance", environments:[]}]);
    throw new Error(method + " " + path);
  });
  const router = createRouter({routeTree:createRootRoute({component:NodesPage}), history:createMemoryHistory({initialEntries:["/"]})});
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  await screen.findByText("worker-unreachable");
  fireEvent.change(screen.getByLabelText("Search nodes"), {target:{value:"bill"}});
  expect(await screen.findByText("worker-ready")).toBeVisible();
  expect(screen.queryByText("worker-unreachable")).toBeNull();
  expect(screen.queryByText("Verify")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Placement map"}));
  const row = await screen.findByRole("row", {name:/billing/});
  expect(within(row).getByText("Placed")).toBeVisible();
  expect(within(row).getByRole("link", {name:"billing"})).toHaveAttribute("href", "/resources/api");
});
