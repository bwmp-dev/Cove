import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import { TerminalPage } from "./terminal";

vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));
vi.mock("../lib/session", () => ({ useSession: () => ({ is_admin: true }) }));
vi.mock("@tanstack/react-router", () => ({ useLocation: () => "n1", Link: () => null }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit = vi.fn();
  },
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    loadAddon = vi.fn();
    open = vi.fn();
    focus = vi.fn();
    dispose = vi.fn();
    onData = () => ({ dispose: vi.fn() });
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("retains ended shells, disconnects just the selected session and cleans up the remainder on navigation", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  let serial = 0;
  const disconnected: string[] = [];
  vi.mocked(request).mockImplementation((method, path) => {
    if (path === "/api/nodes") return Promise.resolve([{ id: "n1", name: "edge", mode: "local", state: "ready", capabilities: { terminal: true } }]);
    if (method === "POST" && path === "/api/terminal") return Promise.resolve({ id: String(++serial) });
    if (method === "DELETE") {
      disconnected.push(path);
      return Promise.resolve();
    }
    if (path.startsWith("/api/terminal/")) return Promise.resolve({ closed: true, offset: 0 });
    throw new Error("Unexpected request " + path);
  });
  const { unmount } = render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <TerminalPage />
      </QueryClientProvider>
    </StrictMode>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
  fireEvent.click(await screen.findByRole("button", { name: "New shell on this node" }));
  await screen.findByRole("button", { name: "edge - Shell 2" });
  expect(disconnected).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  expect(disconnected).toEqual(["/api/terminal/2"]);
  expect(screen.getByRole("button", { name: "edge - Shell 1" })).toHaveAttribute("aria-pressed", "true");
  unmount();
  expect(disconnected).toEqual(["/api/terminal/2", "/api/terminal/1"]);
});
