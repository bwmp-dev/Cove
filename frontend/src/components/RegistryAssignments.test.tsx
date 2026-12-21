import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError, request } from "../api/client";
import { RegistryAssignments } from "./RegistryAssignments";

vi.mock("../api/client", async original => ({...await original<typeof import("../api/client")>(), request: vi.fn()}));
afterEach(() => {vi.clearAllMocks(); vi.unstubAllGlobals();});

it("reviews editable registry assignments and reports partial failure", async () => {
  HTMLDialogElement.prototype.showModal = function () {this.open = true;};
  HTMLDialogElement.prototype.close = function () {this.open = false;};
  vi.stubGlobal("scrollTo", vi.fn());
  const writes: string[] = [];
  const resources = ["api", "jobs", "busy", "viewer", "changed"].map(id => ({
    id, name:id, project_id:"project", project:"Finance", permissions:id === "viewer" ? [] : ["edit"],
    last_operation:id === "busy" ? {state:"running"} : null,
  }));
  vi.mocked(request).mockImplementation((method, path) => {
    if (path === "/api/workloads") return Promise.resolve(resources);
    if (method === "GET") return Promise.resolve({registry_id:path.includes("changed") && writes.length ? "other" : ""});
    writes.push(path);
    if (path.includes("jobs")) throw new ApiError(503, "Registry unavailable");
    return Promise.resolve({ok:true});
  });
  const routeTree = createRootRoute({component: () => <RegistryAssignments registries={[{id:"ghcr", name:"GHCR"}]} />});
  const router = createRouter({routeTree, history:createMemoryHistory({initialEntries:["/"]})});
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  await screen.findByText("Finance");
  const select = document.querySelector("select");
  if (!select) throw new Error("Missing registry selector");
  fireEvent.change(select, {target:{value:"ghcr"}});
  await waitFor(() => expect(screen.getByLabelText(/api \//)).toBeEnabled());
  expect(screen.getByLabelText(/busy \//)).toBeDisabled();
  expect(screen.getByLabelText(/viewer \//)).toBeDisabled();
  for (const label of [/api \//, /jobs \//, /changed \//]) fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole("button", {name:"Review assignments (3)"}));
  expect(writes).toEqual([]);
  fireEvent.click(screen.getByRole("button", {name:"Assign registry"}));
  expect(await screen.findByText(/jobs - Registry unavailable/)).toBeVisible();
  expect(screen.getByText(/api - Assigned/)).toBeVisible();
  expect(screen.getByText(/changed - Assignment changed/)).toBeVisible();
  expect(writes).toEqual(["/api/workloads/api/registry", "/api/workloads/jobs/registry"]);
});
