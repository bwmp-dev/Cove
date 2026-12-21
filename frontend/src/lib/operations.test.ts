import { expect, it } from "vitest";
import type { Operation } from "../api/types";
import { previousSuccess } from "./operations";

it("compares against the closest earlier success for the same resource and action", () => {
  const at = (day: number): Operation => ({
    id: String(day),
    workload_id: "api",
    action: "deploy",
    state: "succeeded",
    result: null,
    created_at: `2026-12-${day}T10:00:00Z`,
  });
  const unrelated: Operation[] = [{ ...at(14), action: "restart" }, { ...at(13), workload_id: "db" }, { ...at(12), state: "failed" }, at(15), at(16)];
  expect(previousSuccess(at(15), unrelated)).toBeUndefined();
  expect(previousSuccess(at(15), [at(10), ...unrelated, at(11)])).toEqual(at(11));
});
