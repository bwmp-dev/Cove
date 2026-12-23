import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import type { Operation, WorkloadSummary } from "../api/types";
import { OperationsTable } from "./OperationsTable";

vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a> }));

const operation = (id: string, workload: string): Operation => ({ id, workload_id: workload, action: "deploy", state: "succeeded", result: null, created_at: "2026-12-22T10:00:00Z", updated_at: "2026-12-22T10:01:00Z" }) as Operation;
const resource: WorkloadSummary = { id: "w1", name: "checkout-api", project: "Storefront platform", environment: "production", project_id: "p", permissions: [], node_id: "n", node: "edge-01", kind: "service" };

it("shows each operation's resource name apart from its placement, without truncating either", () => {
  render(<OperationsTable operations={[operation("a".repeat(32), "w1"), operation("b".repeat(32), "missing")]} resources={[resource]} caption="Operations" />);
  const cell = screen.getAllByRole("cell", { name: "checkout-api Storefront platform / production" })[0]!;
  expect(cell).not.toHaveClass("truncate");
  expect(screen.getAllByText("checkout-api").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Unknown resource").length).toBeGreaterThan(0);
});
