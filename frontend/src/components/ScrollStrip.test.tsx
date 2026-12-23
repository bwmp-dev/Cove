import { act, fireEvent, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ScrollStrip } from "./ScrollStrip";

it("shows which side has more tabs and scrolls towards it", () => {
  let measure = () => {};
  vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { measure = callback; } observe() {} disconnect() {} });
  const { container } = render(<ScrollStrip current="a"><button type="button">Tab</button></ScrollStrip>);
  const strip = container.querySelector<HTMLElement>("[data-strip]")!;
  Object.defineProperties(strip, { clientWidth: { value: 300 }, scrollWidth: { value: 700 } });
  const scrollBy = vi.fn();
  strip.scrollBy = scrollBy;
  expect(container.querySelector("[data-more]")).toBeNull();

  act(() => measure());
  expect(container.querySelector("[data-more=start]")).toBeNull();
  fireEvent.click(container.querySelector("[data-more=end]")!);
  expect(scrollBy).toHaveBeenCalledWith({ left: 225, behavior: "auto" });

  strip.scrollLeft = 400;
  fireEvent.scroll(strip);
  expect(container.querySelector("[data-more=start]")).not.toBeNull();
  expect(container.querySelector("[data-more=end]")).toBeNull();
  vi.unstubAllGlobals();
});
