import { expect, it } from "vitest";
import { passwordHint, passwordError } from "./password";

it("shows characters while matching the API limits for multi-byte passwords", () => {
  const symbol = String.fromCodePoint(0x1f510);
  const value = symbol.repeat(18);
  expect(passwordHint(value)).toContain("18 characters");
  expect(passwordError(value, value)).toBeNull();
  expect(passwordError(value + "a", value + "a")).toMatch(/Shorten/);
  expect(passwordError("a".repeat(15), "a".repeat(15))).toMatch(/longer/);
  expect(passwordError("a".repeat(16), "a".repeat(16))).toBeNull();
});
