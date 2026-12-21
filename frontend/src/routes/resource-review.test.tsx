import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import { Backups } from "../components/Backups";
import { ConfigurationHistory } from "./configuration-history";
import { ResourcePreflight } from "./preflight";
import { Promotion } from "./promotion";
import { Previews } from "./previews";

vi.mock("./workload-detail", () => ({ useResource: () => ({ id: "api", name: "billing", project_id: "p", permissions: ["edit"] }) }));
vi.mock("@tanstack/react-router", () => ({ Link: ({ children, to }: { children: string; to: string }) => <a href={to}>{children}</a>, useBlocker: () => ({ status: "idle" }) }));
vi.mock("../api/client", async original => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));

HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup() {
  vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); disconnect = vi.fn(); });
  vi.mocked(request).mockReset();
  return new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
}

it("reviews preview variable names without exposing values or saving before confirmation", async () => {
  const client = setup();
  const user = userEvent.setup();
  const policy = { enabled: true, hours: 24, domain: "", service: "", port: 3000 };
  const data = { policy, environment_keys: ["OLD"], previews: [] };
  client.setQueryData(["previews", "api"], data);
  vi.mocked(request).mockResolvedValue(data);
  render(<QueryClientProvider client={client}><Previews /></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "Edit preview settings" }));
  await user.click(screen.getByLabelText("Replace preview variables"));
  await user.type(screen.getByLabelText("Preview variables"), "NEW=example-value");
  await user.click(screen.getByRole("button", { name: "Review settings" }));
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Replace all preview variables with: NEW");
  expect(dialog).not.toHaveTextContent("example-value");
  expect(request).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Save preview settings" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("PUT", "/api/workloads/api/previews", { ...policy, environment: { NEW: "example-value" } }));
});

it("requires the resource name and blocks in-place restore when the snapshot disappears", async () => {
  const client = setup();
  const user = userEvent.setup();
  client.setQueryData(["backup-policy", "api"], { backup: { repository: "local", keep_last: 7, interval_hours: 24 } });
  client.setQueryData(["backups", "api"], { backups: [{ id: "one", repository: "local", created_at: "2026-12-01T00:00:00Z" }] });
  render(<QueryClientProvider client={client}><Backups workloadId="api" workloadName="billing" rights={{ backup: true, configure: true, restore: true, download: true, import: true }} support={{ retention: true, instanceEngines: true, transfers: true, snapshots: true }} restoreHeld={null} verifyHeld={null} busy={false} /></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "Restore" }));
  const restore = screen.getByRole("button", { name: "Restore data" });
  expect(restore).toBeDisabled();
  await user.type(screen.getByLabelText("Type billing to confirm"), "billing");
  expect(restore).toBeEnabled();
  act(() => { client.setQueryData(["backups", "api"], { backups: [] }); });
  await waitFor(() => expect(restore).toBeDisabled());
  expect(request).not.toHaveBeenCalled();
});

it("submits only the release selected for review after confirmation", async () => {
  const client = setup();
  const user = userEvent.setup();
  client.setQueryData(["workloads"], [{ id: "origin", project_id: "p", name: "staging", permissions: ["edit"] }]);
  client.setQueryData(["promotion-releases", "origin"], { releases: [{ id: "rev1", created_at: "2026-12-01T00:00:00Z" }] });
  vi.mocked(request).mockImplementation(method => Promise.resolve(method === "POST" ? { id: "operation" } : []));
  render(<QueryClientProvider client={client}><Promotion /></QueryClientProvider>);
  await user.click(screen.getByRole("combobox", { name: "Source resource" }));
  await user.click(screen.getByRole("option", { name: /staging/ }));
  await user.click(screen.getByRole("combobox", { name: "Source release" }));
  await user.click(screen.getByRole("option", { name: /rev1/ }));
  await user.click(screen.getByRole("button", { name: "Review promotion" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("rev1");
  expect(request).not.toHaveBeenCalledWith("POST", expect.anything(), expect.anything());
  await user.click(screen.getByRole("button", { name: "Promote release" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("POST", "/api/workloads/api/promote", { source_id: "origin", release: "rev1", registry_repository: "" }));
});

it("formats changed settings and links to the editor without inventing hidden values", async () => {
  const client = setup();
  const user = userEvent.setup();
  client.setQueryData(["configuration-history", "api"], [{
    id: "r", created_at: "2026-12-01T00:00:00Z", baseline: false,
    changes: ["limits", "environment.FEATURE"],
    diffs: [{ field: "limits", before: '{"api":{"memory_mb":512}}', after: '{"api":{"memory_mb":1024}}' }],
  }]);
  client.setQueryData(["releases", "api"], { releases: [] });
  vi.mocked(request).mockResolvedValue([]);
  render(<QueryClientProvider client={client}><ConfigurationHistory /></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "Formatted diff" }));
  const lines = screen.getByRole("list", { name: "Changes to limits" });
  expect(lines).toHaveTextContent('- "memory_mb": 512');
  expect(lines).toHaveTextContent('+ "memory_mb": 1024');
  expect(screen.getByText("Variable values hidden (1)")).toBeVisible();
  expect(screen.getByRole("link", { name: "Resource limits" })).toHaveAttribute("href", "/resources/$resourceId/limits");
  await user.click(screen.getByRole("button", { name: "Back to summary" }));
  expect(lines).not.toBeInTheDocument();
});

it("groups failed image checks and links to the registry and source", async () => {
  const client = setup();
  const user = userEvent.setup();
  vi.mocked(request).mockResolvedValue({ checks: [
    { name: "Image: api", state: "error", message: "Image unavailable." },
    { name: "Docker", state: "pass", message: "Docker reachable." },
  ] });
  render(<QueryClientProvider client={client}><ResourcePreflight /></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "Run preflight" }));
  expect(await screen.findByText("Fix first (1)")).toBeVisible();
  expect(screen.getByRole("link", { name: "Registry" })).toHaveAttribute("href", "/resources/$resourceId/registry");
  expect(screen.getByRole("link", { name: "Source" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Needs attention (1)" }));
  expect(screen.queryByText("Docker: Passed")).not.toBeInTheDocument();
});
