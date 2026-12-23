import "@testing-library/jest-dom/vitest";

// jsdom does no layout, so observers never report. Tests that need sizes stub their own.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
