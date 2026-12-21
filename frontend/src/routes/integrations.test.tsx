import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import { IntegrationsPage } from "./integrations";

vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));
vi.mock("../lib/session", () => ({ useSession: () => ({ is_admin: false, teams: [], permissions: [] }) }));
vi.mock("@tanstack/react-router", () => ({ useBlocker: () => ({ status: "idle" }) }));
afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.clearAllMocks();
});

function mount(search = "") {
  window.history.replaceState(null, "", "/integrations" + search);
  vi.mocked(request).mockImplementation((_method, path) =>
    Promise.resolve(path === "/api/github/app" ? { configured: false } : path === "/api/cloudflare/oauth" ? { configured: true } : []),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IntegrationsPage />
    </QueryClientProvider>,
  );
  return within(screen.getByRole("group", { name: "Integration view" }));
}

it("starts on status and keeps Cloudflare drafts while switching providers", () => {
  const tabs = mount();
  expect(tabs.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("button", { name: "Use API token" })).not.toBeInTheDocument();
  fireEvent.click(tabs.getByRole("button", { name: "Cloudflare" }));
  fireEvent.click(screen.getByRole("button", { name: "Use API token" }));
  fireEvent.change(screen.getByLabelText("Connection name"), { target: { value: "Draft" } });
  fireEvent.click(tabs.getByRole("button", { name: "GitHub" }));
  expect(screen.queryByRole("textbox", { name: "Connection name" })).not.toBeInTheDocument();
  fireEvent.click(tabs.getByRole("button", { name: "Cloudflare" }));
  expect(screen.getByLabelText("Connection name")).toHaveValue("Draft");
});

it.each([
  ["?github=connected", "GitHub"],
  ["?cloudflare=denied", "Cloudflare"],
])("opens the provider on return from %s", (query, name) => {
  const tabs = mount(query);
  expect(tabs.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
});


it.each(["Git providers", "Secret providers"])("opens team %s", (name) => {
  const tabs = mount();
  fireEvent.click(tabs.getByRole("button", { name }));
  expect(screen.getByRole("heading", { name })).toBeVisible();
});
