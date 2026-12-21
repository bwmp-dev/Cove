import { expect, it } from "vitest";
import { upcomingTicks } from "./job-schedule";

it("skips the current tick and handles the weekly UTC year boundary", () => {
  const times = upcomingTicks("0 3 * * 0", Date.parse("2026-12-27T03:00:00Z"));
  expect(times.map(time => time.toISOString())).toEqual([
    "2027-01-03T03:00:00.000Z",
    "2027-01-10T03:00:00.000Z",
    "2027-01-17T03:00:00.000Z",
  ]);
});

it("leaves custom and disabled schedules to the server", () => {
  expect(upcomingTicks("*/5 * * * *", 0)).toEqual([]);
  expect(upcomingTicks("", 0)).toEqual([]);
});
