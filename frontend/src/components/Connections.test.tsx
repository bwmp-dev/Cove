import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, request } from "../api/client";
import type { Connection } from "../api/connections";
import type { Session } from "../api/queries";
import type { Node } from "../api/types";
import { Connections } from "./Connections";

vi.mock("../api/client", async original => ({...await original<typeof import("../api/client")>(), request: vi.fn()}));
// A test may replace the default instance administrator session.
const sessionOverride = vi.hoisted(() => ({ current: null as Session | null }));
vi.mock("../lib/session", () => ({ useSession: () => sessionOverride.current ?? ({ is_admin: true, team_id: "one", teams: [{ id: "one", name: "Team", role: "owner", grants: [] }], permissions: ["view", "read_secrets", "operate", "edit_configuration", "manage_backups", "manage_members"] }) }));
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {this.open = true;};
  HTMLDialogElement.prototype.close = function () {this.open = false;};
});
beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); disconnect = vi.fn(); }));
afterEach(() => {
  sessionOverride.current = null;
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const b2: Connection = { id: "c1", name: "Offsite", storage: { protocol: "b2", endpoint: "", path: "cove/prod", access_key: "0012ab" } };
const node = (id: string, capabilities: { backup_retention: boolean; backblaze_b2: boolean }): Node => ({ id, name: id, address: "", port: 22, state: "ready", mode: "ssh", last_checked_at: null, capabilities: { infrastructure: true, ...capabilities, protocol: 1, os: "linux", arch: "amd64", docker: "", compose: "", ready: true } });

function renderConnections(connections: Connection[]) {
  vi.mocked(request).mockImplementation((method: string, path: string) => {
    if (method !== "GET") return Promise.resolve({ ok: true });
    if (path === "/api/nodes") return Promise.resolve([node("upgraded", { backup_retention: true, backblaze_b2: true }), node("retention-only", { backup_retention: true, backblaze_b2: false }), node("legacy", { backup_retention: false, backblaze_b2: false })]);
    return Promise.resolve(connections);
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Connections kind="storage-locations" /></QueryClientProvider>);
}

it("creates a native B2 location with key labels and no endpoint or CA", async () => {
  const user = userEvent.setup();
  renderConnections([]);
  await user.click(await screen.findByRole("button", { name: "Add storage location" }));
  await user.click(screen.getByRole("combobox", { name: "Protocol" }));
  await user.click(screen.getByRole("option", { name: "Backblaze B2" }));
  expect(screen.queryByLabelText("Endpoint")).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Private CA certificate/)).not.toBeInTheDocument();
  expect(screen.getByText("Requires upgraded workers")).toBeInTheDocument();
  await user.type(screen.getByLabelText("Name"), "Offsite");
  await user.type(screen.getByLabelText("Bucket and path"), "/cove");
  await user.type(screen.getByLabelText("Application key ID"), "0012ab");
  await user.type(screen.getByLabelText("Application key"), "K001secret");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText("Start with the bucket name, without a leading slash.")).toBeInTheDocument();
  expect(screen.getByLabelText("Bucket and path")).toHaveFocus();
  expect(request).not.toHaveBeenCalledWith("POST", expect.anything(), expect.anything());

  await user.clear(screen.getByLabelText("Bucket and path"));
  await user.type(screen.getByLabelText("Bucket and path"), "cove/prod");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("POST", "/api/storage-locations", { name: "Offsite", storage: { protocol: "b2", endpoint: "", path: "cove/prod", access_key: "0012ab", secret_key: "K001secret" } }));
});

it("leaves the application key blank when editing and keeps it optional", async () => {
  renderConnections([b2]);
  expect(await screen.findByText("Backblaze B2 · cove/prod")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByLabelText("Application key ID")).toHaveValue("0012ab");
  expect(screen.getByLabelText("Application key")).toHaveValue("");
  expect(screen.getByLabelText("Application key")).not.toBeRequired();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("PUT", "/api/storage-locations/c1", { name: "Offsite", storage: { protocol: "b2", endpoint: "", path: "cove/prod", access_key: "0012ab", secret_key: "" } }));
});

it("only offers upgraded workers for B2 connection tests", async () => {
  const user = userEvent.setup();
  renderConnections([b2]);
  await user.click(await screen.findByRole("button", { name: "Test" }));
  expect(await screen.findByText(/Only upgraded workers are listed/)).toBeInTheDocument();
  await user.click(screen.getByRole("combobox", { name: "Node" }));
  expect(screen.getByRole("option", { name: "upgraded" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "retention-only" })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "legacy" })).not.toBeInTheDocument();
});

// Fixtures only: no registry is contacted.
const session: Session = { user: "admin", user_id: "u1", email: "admin@example.test", name: "Admin", is_admin: false, has_password: true, github_linked: false, team_id: "t1", teams: [{ id: "t1", name: "Team", role: "admin", grants: [] }], permissions: ["view", "read_secrets", "operate", "edit_configuration", "manage_backups", "manage_members"] };
const registryConnections: Connection[] = [
  { id: "c1", name: "Team registry (m1abcdef)", managed_registry_id: "m1", registry: { server: "registry.example.test", username: "cove_registry" } },
  { id: "c2", name: "GitHub packages", registry: { server: "ghcr.io", username: "team" } },
];

it("keeps Test but hides Edit and Delete on the connection generated for a managed registry", async () => {
  vi.mocked(request).mockImplementation((method: string, path: string) => (path === "/api/workloads" ? Promise.resolve([]) : method === "GET" && path === "/api/registries" ? Promise.resolve(registryConnections) : Promise.reject(new Error(`unexpected request ${method} ${path}`))));
  sessionOverride.current = session;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Connections kind="registries" />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", {name:"Team registry (m1abcdef)"});
  const workspace = within(screen.getByRole("region", {name:"Registry settings"}));
  expect(workspace.getByText(/Managed by Cove/)).toBeInTheDocument();
  expect(workspace.getByRole("link", { name: "View managed registry" })).toHaveAttribute("href", "#managed-registry-m1");
  expect(workspace.getByRole("button", { name: "Test connection" })).toBeInTheDocument();
  expect(workspace.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  expect(workspace.queryByRole("button", { name: "Delete registry" })).not.toBeInTheDocument();
  fireEvent.click(workspace.getByRole("button", {name:"Switch"}));
  fireEvent.click(screen.getByRole("button", {name:/GitHub packages/}));
  expect(workspace.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  expect(await workspace.findByRole("button", { name: "Delete registry" })).toBeInTheDocument();
  expect(workspace.queryByText(/Managed by Cove/)).not.toBeInTheDocument();
});

function setup(kind: "registries" | "storage-locations", wide = false) {
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("matchMedia", () => ({matches:wide, addEventListener:vi.fn(), removeEventListener:vi.fn()}));
  let attempts = 0;
  vi.mocked(request).mockImplementation((method, path) => {
    if (path === "/api/registries") return Promise.resolve([
      {id:"first", name:"Primary", registry:{server:"first.test",username:"reader"}},
      {id:"second", name:"Secondary", registry:{server:"second.test",username:"builder"}},
    ]);
    if (path === "/api/storage-locations") return Promise.resolve([
      {id:"nas", name:"NAS", storage:{protocol:"sftp", endpoint:"sftp://nas.test", path:"/backup"}},
    ]);
    if (path === "/api/nodes") return Promise.resolve([{id:"worker",name:"Worker",state:"ready",capabilities:{infrastructure:true}}]);
    if (path === "/api/workloads") return Promise.resolve([{id:"api",name:"Orders",project:"Commerce",node:"Worker"}]);
    if (path === "/api/workloads/api/registry") return Promise.resolve({registry_id:"second"});
    if (method === "PUT" && path === "/api/registries/second") return Promise.resolve({id:"second"});
    if (method === "POST" && path.endsWith("/test")) {
      if (attempts++ === 0) throw new ApiError(502, "Connection failed");
      return Promise.resolve({ok:true});
    }
    throw new Error("Unexpected request " + path);
  });
  const routeTree = createRootRoute({component: () => <Connections kind={kind} />});
  const router = createRouter({routeTree, history:createMemoryHistory({initialEntries:["/"]})});
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  return client;
}

function testFromWorker() {
  const select = document.querySelector("select");
  if (!select) throw new Error("Missing node selector");
  fireEvent.change(select, {target:{value:"worker"}});
  fireEvent.click(screen.getByRole("button", {name:"Run test"}));
}

it("switches registries on mobile and edits only the selected registry inline", async () => {
  setup("registries");
  fireEvent.click(await screen.findByRole("button", {name:"Switch"}));
  const dialog = screen.getByRole("dialog", {name:"Switch registry"});
  fireEvent.click(within(dialog).getByRole("button", {name:/Secondary/}));
  expect(await screen.findByRole("link", {name:"Orders"})).toHaveAttribute("href", "/resources/api/registry");
  expect(screen.getByRole("button", {name:"Delete registry"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button", {name:"Edit"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Password or access token")).toHaveValue("");
  expect(screen.getByRole("button", {name:"Switch"})).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Name"), {target:{value:"Secondary renamed"}});
  fireEvent.click(screen.getByRole("button", {name:"Save changes"}));
  await waitFor(() => expect(request).toHaveBeenCalledWith("PUT","/api/registries/second",{
    name:"Secondary renamed", registry:{server:"second.test",username:"builder",password:""},
  }));
});

it("routes failed registry tests to the selected credentials", async () => {
  setup("registries", true);
  fireEvent.click(await screen.findByRole("button", {name:/Secondary/}));
  fireEvent.click(screen.getByRole("button", {name:"Test connection"}));
  await screen.findByText("Worker", {selector:"option"});
  testFromWorker();
  expect(await screen.findByText(/pull access/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Edit credentials"}));
  expect(screen.getByLabelText("Registry host")).toHaveValue("second.test");
});

it("guides SSH host key verification and retries the saved location", async () => {
  setup("storage-locations");
  fireEvent.click(await screen.findByRole("button", {name:"Test"}));
  await screen.findByText("Worker", {selector:"option"});
  testFromWorker();
  expect(await screen.findByText(/Confirm the SSH host key/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Run test again"}));
  expect(await screen.findByText("Connection test succeeded.")).toBeVisible();
  expect(screen.queryByText("How to fix it")).toBeNull();
  expect(request).toHaveBeenCalledWith("POST","/api/storage-locations/nas/test",{node_id:"worker"});
});

it("keeps the edit tied to the original registry when the directory refreshes", async () => {
  const client = setup("registries", true);
  fireEvent.click(await screen.findByRole("button", {name:"Edit"}));
  fireEvent.change(screen.getByLabelText("Name"), {target:{value:"Renamed"}});
  client.setQueryData(["connections", "registries"], [{id:"second", name:"Secondary", registry:{server:"second.test", username:"builder"}}]);
  expect(await screen.findByText(/registry has changed or was removed/)).toBeVisible();
  expect(screen.getByLabelText("Registry host")).toHaveValue("first.test");
  expect(screen.getByRole("button", {name:"Save changes"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button", {name:"Cancel"}));
  expect(await screen.findByRole("heading", {name:"Secondary"})).toBeVisible();
});
