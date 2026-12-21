import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { LogPanel } from "./LogViewer";

const logs = [
  "api-1  | 2026-12-20T12:00:11.887Z started",
  "api-1  | 2026-12-20T12:00:12.887Z retry",
  "db-1   | 2026-12-20T12:00:13.887Z refused",
  "api-1  | 2026-12-20T12:01:11.887Z ERROR",
  "api-1  | 2026-12-20T12:01:12.887Z stopped",
].join("\n");

function mount() {
  const client = new QueryClient();
  client.setQueryData(["logs"], { logs });
  render(
    <QueryClientProvider client={client}>
      <LogPanel
        containerLogs
        label="Runtime"
        description="Polling"
        emptyText="Waiting"
        options={{ queryKey: ["logs"], queryFn: () => Promise.resolve({ logs }), refetchInterval: 5000, staleTime: Infinity }}
      />
    </QueryClientProvider>,
  );
  return client;
}

it("scopes search context and UTC timeline to the selected container", () => {
  mount();
  const output = screen.getByRole("region");
  fireEvent.click(screen.getByRole("button", { name: "api-1" }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "error" } });
  expect(output).toHaveTextContent("ERROR");
  expect(output).not.toHaveTextContent("retry");
  fireEvent.click(screen.getByText("Show context"));
  expect(output).toHaveTextContent("retry");
  expect(output).toHaveTextContent("stopped");
  expect(output).not.toHaveTextContent(/refused|started/);
  fireEvent.click(screen.getByText("Timeline"));
  expect(output.querySelectorAll("time")).toHaveLength(2);
  expect(output).toHaveTextContent("12:01 UTC");
});

it("keeps a paused log stable even if another viewer refreshes it", () => {
  const client = mount();
  fireEvent.click(screen.getByText("Pause"));
  act(() => {
    client.setQueryData(["logs"], { logs: "new output" });
  });
  expect(screen.getByRole("region")).toHaveTextContent("started");
  fireEvent.click(screen.getByText("Resume"));
  expect(screen.getByRole("region")).toHaveTextContent("new output");
});
