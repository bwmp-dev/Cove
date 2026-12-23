import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api/client";
import type { Project } from "../api/projects";
import type { WorkloadSummary } from "../api/types";
import { matrixRows, NeedsAttention, ResourceMatrix, rowDifference } from "./ResourceMatrix";
import { resourceState } from "./resourceStatus";

vi.mock("@tanstack/react-router", () => ({ Link: ({ children, className }: { children: ReactNode; className?: string }) => <a href="#link" className={className}>{children}</a> }));
vi.mock("../api/client", () => ({ request: vi.fn(), errorMessage: (error: unknown) => String(error) }));
afterEach(() => vi.clearAllMocks());

const permissions = ["read", "operate", "edit"] as const;
const project: Project = {
  id: "p",
  name: "Finance",
  permissions: [...permissions],
  environments: [
    { id: "prod", name: "production", permissions: [...permissions] },
    { id: "stage", name: "staging", permissions: [...permissions] },
    { id: "pr", name: "pr-184", preview_id: "v1", permissions: [...permissions] },
  ],
};

const resource = (id: string, name: string, environment: string | undefined, node: string, state: "succeeded" | "failed" = "succeeded", kind: WorkloadSummary["kind"] = "service"): WorkloadSummary => ({
  id, name, kind, permissions: [...permissions], project_id: "p", environment_id: environment, node_id: node, node, deployed: true,
  last_operation: { id: `op-${id}`, action: "deploy", state, created_at: "2026-12-20T10:00:00Z" },
});

const resources = [
  resource("a1", "billing-api", "prod", "edge-01", "failed"),
  resource("a2", "billing-api", "stage", "test-01"),
  resource("a3", "billing-api", "pr", "test-01"),
  resource("b1", "invoice-export", "prod", "jobs-01", "failed", "job"),
  resource("c1", "ledger-db", "prod", "data-01"),
  resource("c2", "ledger-db", "stage", "test-02"),
  resource("s1", "finance-secrets", undefined, "edge-02"),
];

function renderWithClient(children: ReactNode) {
  vi.mocked(request).mockImplementation((_method: string, path: string) => (path === "/api/operations" ? Promise.resolve([]) : Promise.reject(new Error(`unexpected ${path}`))));
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>);
}

it("lines up environment resources by name and leaves project resources out", () => {
  const rows = matrixRows(resources);
  expect(rows.map((row) => row.name)).toEqual(["billing-api", "invoice-export", "ledger-db"]);
  expect([...rows[0]!.cells.keys()]).toEqual(["prod", "stage", "pr"]);
});

it("counts differences between created environments but not preview copies", () => {
  const status = (item: WorkloadSummary) => resourceState(item, item.last_operation ?? null);
  const production = project.environments.filter((environment) => !environment.preview_id);
  const [billing, invoice, ledger] = matrixRows(resources);
  expect(rowDifference(billing!, production, status)).toBe("Status differs");
  expect(rowDifference(invoice!, production, status)).toBe("Only in production");
  expect(rowDifference(ledger!, production, status)).toBeNull();
});

it("shows each environment as a column, filters to differences and compares two environments", () => {
  renderWithClient(<ResourceMatrix project={project} resources={resources} />);
  const table = screen.getByRole("table", { name: "Resources in Finance by environment" });
  const invoice = within(table).getByRole("row", { name: /invoice-export/ });
  expect(within(invoice).getByText("Run failed")).toBeInTheDocument();
  expect(within(invoice).getByText("Not in staging")).toBeInTheDocument();
  expect(within(invoice).getByText("Not copied")).toBeInTheDocument();
  expect(screen.getByText(/1 project resource belongs to the project/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /Only differences/ }));
  expect(within(table).queryByRole("row", { name: /ledger-db/ })).not.toBeInTheDocument();

  fireEvent.click(within(table).getByRole("button", { name: "billing-api" }));
  expect(screen.getByText("Status differs")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Compare" }));
  const comparison = screen.getByRole("table", { name: "production compared with staging" });
  expect(within(comparison).getByText("Only in production")).toBeInTheDocument();
  expect(screen.getByText(/Same in both: ledger-db/)).toBeInTheDocument();
});

it("lists failing resources with their environment", () => {
  renderWithClient(<NeedsAttention project={project} resources={resources} />);
  const list = screen.getByRole("list", { name: "Resources that need attention in Finance" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  expect(within(list).getByText("Deploy failed · production")).toBeInTheDocument();
  expect(within(list).getByText("Run failed · production")).toBeInTheDocument();
});

// A full-width column inside a max-content table makes browsers lay the table out a million pixels wide.
it("never pairs a full-width column with the max-content table", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  renderWithClient(<ResourceMatrix project={project} resources={resources} />);
  for (const header of screen.getAllByRole("columnheader")) expect(header).not.toHaveClass("w-full");
  vi.unstubAllGlobals();
});
