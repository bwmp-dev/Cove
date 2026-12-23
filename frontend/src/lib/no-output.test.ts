import { expect, it } from "vitest";
import type { Container } from "../api/types";
import { noOutputMessage } from "./operations";

const resource = { kind: "service", deployed: false, manually_stopped: false } as const;
const container = (state: string) => ({ state }) as Container;

it("suggests deploying only when nothing shows the resource was ever deployed", () => {
  expect(noOutputMessage(resource, [])).toMatch(/Deploy to start/);
  // Adopted resources and pruned history leave deployed false while containers run.
  expect(noOutputMessage(resource, [container("running")])).toMatch(/^The resource is running/);
  expect(noOutputMessage(resource, [container("exited")])).not.toMatch(/Deploy to/);
  expect(noOutputMessage({ ...resource, deployed: true }, [])).not.toMatch(/Deploy to/);
  expect(noOutputMessage({ ...resource, manually_stopped: true }, [])).not.toMatch(/Deploy to/);
  // Unknown container state is not proof that nothing is running.
  expect(noOutputMessage(resource, undefined)).not.toMatch(/Deploy to/);
});

it("does not say a job never ran when its history was pruned", () => {
  expect(noOutputMessage({ ...resource, kind: "job" }, undefined)).toBe("This job has not run recently. Deploy runs it once.");
});
