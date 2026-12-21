import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import { AdminPage, UsersPage } from "./admin";

const session = vi.hoisted(() => ({ is_admin: true }));
vi.mock("../api/client", () => ({ request: vi.fn(), errorMessage: () => "Update unavailable", isStatus: () => false }));
vi.mock("../lib/session", () => ({ useSession: () => session }));
vi.mock("@tanstack/react-router", () => ({ useRouterState: () => "", useNavigate: () => vi.fn(), useBlocker: () => ({ status: "idle" }), Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
// jsdom does not implement modal dialogs.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

function securityResponse(path: string) {
  if (path === "/api/settings/security-posture") return Promise.resolve({ checks: [
    { id: "admin_second_factor_required", status: "warn", message: "Review the second-factor requirement." },
    { id: "audit_export_retention", status: "pass", message: "Audit retention checked." },
  ] });
  if (path === "/api/settings/oidc/providers") return Promise.resolve([]);
  if (path === "/api/settings/sign-in") return Promise.resolve({ password_login_disabled: false, oidc_registration_enabled: false, oidc_auto_redirect: "" });
  if (path === "/api/settings/template-repositories") return Promise.resolve({ repositories: [] });
  if (path === "/api/settings/second-factor") return Promise.resolve({ require_second_factor: false });
  if (path === "/api/settings/github-team-sync") return Promise.resolve({ sources: [] });
  if (path === "/api/settings/scim") return Promise.resolve({ enabled: false, token_configured: false, oidc_provider_id: "", rotated_at: null, version: 0, base_url: "https://cove.example.com/scim/v2" });
  if (path === "/api/settings/scim/groups") return Promise.resolve({ groups: [] });
  if (path === "/api/settings/scim/links") return Promise.resolve({ links: [] });
  if (path === "/api/settings/ldap/providers") return Promise.resolve({ network_policy_configured: true, providers: [] });
  if (path === "/api/users") return Promise.resolve([]);
  if (path === "/api/settings/scim/activity") return Promise.resolve({ activity: [] });
  if (path === "/api/settings/directory/teams") return Promise.resolve({ teams: [] });
  if (path === "/api/settings/audit-export") return Promise.resolve({ configuration: { webhook_url: "", syslog_address: "", syslog_tls: true, retention_days: 365 }, webhook_secret_configured: false, pending_deliveries: 0 });
  return undefined;
}

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); disconnect = vi.fn(); }));
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); session.is_admin = true; });

const fresh = new Date().toISOString();
function target(overrides: Record<string, unknown>) {
  return { version: "v0.2.0", revision: "beta-rev-0000001", schema_hash: "s1", revision_time: fresh, checked_at: fresh, source_root: "root", source_generation: 2, available: true, downgrade: false, allowed: true, message: "The observed channel does not downgrade the installed panel.", ...overrides };
}

function mockUpdates(updates: Record<string, unknown>, put?: (body: unknown) => Promise<unknown>) {
  vi.mocked(request).mockImplementation((method, path, body) => {
    if (path === "/api/settings/integrations") return Promise.resolve({ smtp: { host: "", port: "", username: "", from: "", password_set: false }, github: { client_id: "", client_secret_set: false, callback_url: "https://cove.example.com/auth/github/callback" } });
    if (path === "/api/settings") return Promise.resolve({ registration_enabled: false, email_enabled: false, github_enabled: false });
    const security = securityResponse(path);
    if (security) return security;
    if (path === "/api/updates" && method === "PUT") return put ? put(body) : Promise.resolve({ ...updates, channel: (body as { channel: string }).channel });
    if (path === "/api/settings/retention") return Promise.resolve({ metric_rows: 200000, metric_bytes: 268435456, log_rows: 200000, log_bytes: 134217728, log_days: 7, audit_days: 90, raw_days: 1, hour_days: 30, day_days: 365, operation_rows: 100000, operation_days: 90 });
    if (path === "/api/settings/operation-retention") return Promise.resolve([]);
    if (path === "/api/storage-locations") return Promise.resolve([]);
    if (path === "/api/settings/panel-backup") return Promise.resolve({ config: { enabled: false, interval_hours: 24, keep_last: 7, keep_days: 30, max_bytes: 8589934592, storage_id: "" }, password_set: false, agent_id: "", checked_at: null, last_error: "", updates_paused: false, pending_recovery: false, offsite_pending: false, public_origin: "https://cove.example.com", snapshots: [], jobs: [] });
    if (path === "/api/settings/transfer-limits") return Promise.resolve({ backup_bytes: 1073741824, min_backup_bytes: 1048576, max_backup_bytes: 68719476736 });
    if (path === "/api/settings/file-transfer-limits") return Promise.resolve({ file_bytes: 67108864, min_file_bytes: 1048576, max_file_bytes: 1073741824, editor_bytes: 32768 });
    if (path === "/api/settings/storage-usage") return Promise.resolve({ metrics: { rows: 0, bytes: 0, basis: "" }, logs: { rows: 0, bytes: 0, basis: "" }, audit: { rows: 0, bytes: 0, basis: "" }, operations: { rows: 0, bytes: 0, basis: "" } });
    return Promise.resolve(updates);
  });
}

function renderAdmin() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdminPage /></QueryClientProvider>);
}

it("saves an allowed channel bound to the reviewed target revision", async () => {
  mockUpdates({ channel: "release", version: "v0.1.0", build_channel: "release", revision: "abc", targets: { release: target({ version: "v0.1.0", revision: "abc" }), beta: target({}) } });
  renderAdmin();
  expect(await screen.findByText("v0.2.0")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("combobox", { name: "Update channel" }));
  fireEvent.click(await screen.findByRole("option", { name: "Beta — every successful main build" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("PUT", "/api/updates", { channel: "beta", target_revision: "beta-rev-0000001" }));
  expect(await screen.findByText("Update channel saved")).toBeInTheDocument();
});

it("asks for explicit confirmation naming both versions before a downgrade", async () => {
  mockUpdates({ channel: "beta", version: "v0.3.0", build_channel: "beta", revision: "def", targets: { beta: target({ version: "v0.3.0", revision: "def" }), release: target({ version: "v0.1.0", revision: "rel-rev-111111", downgrade: true, message: "This channel would downgrade the panel." }) } });
  renderAdmin();
  fireEvent.click(await screen.findByRole("combobox", { name: "Update channel" }));
  fireEvent.click(await screen.findByRole("option", { name: "Release — published stable versions" }));
  const dialog = await screen.findByRole("dialog", { name: "Downgrade the panel?" });
  expect(dialog).toHaveTextContent("v0.3.0");
  expect(dialog).toHaveTextContent("v0.1.0");
  expect(request).not.toHaveBeenCalledWith("PUT", "/api/updates", expect.anything());
  fireEvent.click(within(dialog).getByRole("button", { name: "Switch to release" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("PUT", "/api/updates", { channel: "release", confirm_downgrade: true, target_revision: "rel-rev-111111" }));
});

it("never offers a blocked or unobserved channel", async () => {
  mockUpdates({ channel: "beta", version: "v0.3.0", build_channel: "beta", revision: "def", targets: { beta: target({ version: "v0.3.0", revision: "def" }), release: target({ version: "v0.1.0", downgrade: true, allowed: false, message: "Blocked: this channel would downgrade to a different schema." }) } });
  renderAdmin();
  expect(await screen.findByText("Blocked: this channel would downgrade to a different schema.")).toBeInTheDocument();
  expect(screen.getByText("Blocked")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("combobox", { name: "Update channel" }));
  const option = await screen.findByRole("option", { name: "Release — published stable versions" });
  expect(option).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(option);
  expect(screen.queryByRole("dialog", { name: "Downgrade the panel?" })).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalledWith("PUT", "/api/updates", expect.anything());
});

it("reports a rejected channel change from the API", async () => {
  mockUpdates({ channel: "release", version: "v0.1.0", build_channel: "release", revision: "abc", targets: { release: target({ version: "v0.1.0", revision: "abc" }), beta: target({}) } }, () => Promise.reject(new Error("channel observation changed")));
  renderAdmin();
  fireEvent.click(await screen.findByRole("combobox", { name: "Update channel" }));
  fireEvent.click(await screen.findByRole("option", { name: "Beta — every successful main build" }));
  expect(await screen.findByText("Could not change update channel")).toBeInTheDocument();
});

it("keeps channel controls private to instance administrators", () => {
  session.is_admin = false;
  render(<QueryClientProvider client={new QueryClient()}><AdminPage /></QueryClientProvider>);
  expect(screen.queryByRole("combobox", { name: "Update channel" })).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
});

it("narrows the settings directory to checks requiring review and opens the selected editor", async () => {
  mockUpdates({ channel: "release", version: "v0.1.0", build_channel: "release", revision: "abc" });
  renderAdmin();
  const directory = within(screen.getByRole("region", { name: "Instance settings" }));
  await screen.findByText("Review the second-factor requirement.");
  fireEvent.click(directory.getByRole("combobox", { name: "Settings status" }));
  fireEvent.click(await screen.findByRole("option", { name: "Needs review" }));
  expect(directory.getByText("1 of 20 areas")).toBeInTheDocument();
  expect(directory.queryByText("Audit export")).not.toBeInTheDocument();
  fireEvent.click(directory.getByRole("button", { name: /Two-step verification/ }));
  expect(await screen.findByRole("dialog", { name: "Two-step verification" })).toBeInTheDocument();
});

it("shows deprovisioning and opens full sign-in history without changing the account", async () => {
  vi.mocked(request).mockImplementation((_method, path) => {
    if (path === "/api/users") return Promise.resolve([{ id: "u1", name: "Lee", email: "lee@example.test", disabled: true, is_admin: false }]);
    if (path === "/api/settings/scim/links") return Promise.resolve({ links: [{ user_id: "u1", active: false, deleted_at: null }] });
    return Promise.resolve([]);
  });
  render(<QueryClientProvider client={new QueryClient()}><UsersPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Manage lee@example.test" }));
  const drawer = within(await screen.findByRole("dialog", { name: "Lee" }));
  expect(await drawer.findByText("Deactivated by the identity provider")).toBeInTheDocument();
  fireEvent.click(drawer.getByRole("button", { name: "Show all sign-in history" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Sign-in history" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back to Lee" }));
  fireEvent.click(screen.getByRole("button", { name: /Enable lee/ }));
  const confirmation = within(screen.getByRole("dialog", { name: "Enable lee@example.test?" }));
  fireEvent.click(confirmation.getByRole("button", { name: "Cancel" }));
  expect(vi.mocked(request).mock.calls.every(([method]) => method === "GET")).toBe(true);
});
