import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import { HealthAlertList } from "./HealthAlerts";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params }: { children: ReactNode; to: string; params: Record<string, string> }) => <a href={Object.entries(params).reduce((path, [key, value]) => path.replace(`$${key}`, value), to)}>{children}</a>,
}));
vi.mock("../api/client", () => ({ request: vi.fn(), errorMessage: (error: unknown) => String(error) }));
afterEach(() => vi.clearAllMocks());

const alert = (kind: string, subject: string, message: string) => ({ kind, subject, message, first_seen: "2026-12-22T10:00:00Z", checked_at: "2026-12-22T11:00:00Z", active: true });

it("names the project and environment so alerts for resources with the same name differ", async () => {
  const environments = [{ id: "prod", name: "production", permissions: [] }, { id: "pr", name: "pr-7", preview_id: "v1", permissions: [] }];
  vi.mocked(request).mockImplementation((_method, path) => {
    if (path === "/api/projects") return Promise.resolve([{ id: "p", name: "Shop", permissions: [], environments }]);
    if (path === "/api/workloads") return Promise.resolve([{ id: "w1", name: "api", project_id: "p", environment_id: "prod" }, { id: "w2", name: "api", project_id: "p", environment_id: "pr" }]);
    if (path === "/api/nodes") return Promise.resolve([{ id: "n1", name: "edge-01", state: "unreachable" }]);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
  const message = "Resource stopped unexpectedly or unhealthy: api";
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HealthAlertList alerts={[alert("resource_unhealthy", "w1", message), alert("resource_unhealthy", "w2", message), alert("node_unreachable", "n1", "Worker unavailable: edge-01"), alert("backup_overdue", "gone", "Scheduled backup overdue for old")]} />
    </QueryClientProvider>,
  );
  const production = await screen.findByRole("link", { name: "Shop / production" });
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]).toContainElement(production);
  expect(within(rows[0]!).getByRole("link", { name: message })).toHaveAttribute("href", "/resources/w1");
  expect(within(rows[1]!).getByRole("link", { name: "Shop / pr-7" })).toBeInTheDocument();
  expect(within(rows[1]!).getByRole("link", { name: message })).toHaveAttribute("href", "/resources/w2");
  expect(within(rows[2]!).getByRole("link", { name: "Worker unavailable: edge-01" })).toHaveAttribute("href", "/nodes/n1");
  expect(within(rows[3]!).queryByRole("link")).toBeNull();
  expect(rows[3]).toHaveTextContent("Scheduled backup overdue for old");
});
