import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import type { WorkloadSummary } from "../api/types";
import type { PrivateConnection } from "../lib/connections";
import { EnvironmentResourceList } from "./EnvironmentResourceList";

vi.mock("@tanstack/react-router", () => ({ Link: ({ children, className }: { children: ReactNode; className?: string }) => <a href="#link" className={className}>{children}</a> }));
vi.mock("../api/client", () => ({ request: vi.fn(), errorMessage: (error: unknown) => String(error) }));
afterEach(() => vi.clearAllMocks());

const resource = (id: string, node: string): WorkloadSummary => ({
  id, name: id, kind: "service", permissions: ["read"], project_id: "p", environment_id: "e1", node_id: node, node, deployed: true, last_operation: null,
});

const connection = (id: string, source: string, target: string): PrivateConnection => ({
  id, source: { id: source, name: source, restricted: false }, target: { id: target, name: target, restricted: false }, port: 5432, alias: `${target}.internal`, protocol: "tcp",
  cross_node: true, state: "applied", sides: [], broader_access: [], can_edit: true, can_remove: true, can_retry: false, updated_at: "2026-12-20T00:00:00Z",
});

it("filters by name and inspects a resource's dependencies inline", async () => {
  vi.mocked(request).mockResolvedValue([]);
  const onShowGraph = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EnvironmentResourceList
        resources={[resource("billing-api", "edge-01"), resource("ledger-db", "data-01"), resource("payouts", "edge-02")]}
        caption="Resources in production"
        scope="production"
        links={{ connections: [connection("c1", "billing-api", "ledger-db"), connection("c2", "payouts", "billing-api")], networks: [] }}
        onShowGraph={onShowGraph}
      />
    </QueryClientProvider>,
  );

  fireEvent.change(screen.getByRole("searchbox", { name: "Filter resources" }), { target: { value: "ledger" } });
  expect(within(screen.getByRole("table", { name: "Resources in production" })).getAllByRole("row")).toHaveLength(2);
  expect(screen.getByRole("status")).toHaveTextContent("1 of 3 resources");
  fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
  expect(within(screen.getByRole("table", { name: "Resources in production" })).getAllByRole("row")).toHaveLength(4);

  fireEvent.click(screen.getByRole("button", { name: "Inspect billing-api" }));
  expect(screen.getByRole("list", { name: "billing-api connects to these" })).toHaveTextContent("ledger-db");
  expect(screen.getByRole("list", { name: "These connect to billing-api" })).toHaveTextContent("payouts");
  expect(await screen.findByText("No operations yet.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show in graph" }));
  expect(onShowGraph).toHaveBeenCalled();
});
