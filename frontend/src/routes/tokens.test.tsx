import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import { TokensPage } from "./tokens";

vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock("../lib/session", () => ({ useSession: () => ({ is_admin: false, teams: [] }) }));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("keeps a replacement scoped and requires a separate confirmation to revoke the original", async () => {
  vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); disconnect = vi.fn(); });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.mocked(request).mockImplementation((method, path) => {
    if (path === "/api/access-tokens") return Promise.resolve([]);
    if (path === "/api/workloads") return Promise.resolve([{ id: "w1", name: "Worker", permissions: ["read", "operate"] }]);
    if (method === "POST") return Promise.resolve({ token: "fixture" });
    return Promise.resolve([{ id: "t1", name: "Deploy", permission: "operate", workload_id: "w1", expires_at: "2030-01-01T00:00:00Z" }]);
  });
  render(<QueryClientProvider client={new QueryClient()}><TokensPage /></QueryClientProvider>);
  expect(await screen.findByText("No API keys created.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Resource tokens" }));
  fireEvent.click(await screen.findByRole("button", { name: "Replace Deploy" }));
  const editor = within(screen.getByRole("dialog", { name: "Create replacement" }));
  expect(editor.getByRole("combobox", { name: "Resource" })).toBeDisabled();
  expect(editor.getByRole("combobox", { name: "Permission" })).toBeDisabled();
  fireEvent.click(editor.getByRole("button", { name: "Create token" }));
  expect(await editor.findByLabelText("New resource token")).toHaveValue("fixture");
  expect(request).toHaveBeenCalledWith("POST", "/api/tokens", { name: "Deploy", workload_id: "w1", permission: "operate", days: 30 });
  fireEvent.click(editor.getByRole("button", { name: "Revoke original" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(editor.getByLabelText("New resource token")).toHaveValue("fixture");
  expect(request).not.toHaveBeenCalledWith("DELETE", "/api/tokens/t1");
});
