import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError, request } from "../api/client";
import type { DatabaseEngineId } from "../api/types";
import { DatabaseConfigure } from "./DatabaseForm";

vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));
afterEach(() => vi.clearAllMocks());

const engines = {
  engines: [
    { engine: "postgresql", name: "PostgreSQL", version: "18.7-alpine", versions: ["18.7-alpine", "17.12-alpine", "18.6-postgis3.6"], version_details: [{ version: "17.12-alpine", image: "postgres:17.12-alpine", variant: "" }, { version: "18.6-postgis3.6", image: "postgis/postgis:18-3.6@sha256:abc", variant: "postgis", warning: "Linux amd64 only. This pinned image contains PostgreSQL 18.6." }], image: "postgres:18.7-alpine", service: "postgres", port: 5432, template_id: "postgres", template_revision: "rev-1", logical_backup: true, minimum: { cpus: 0.5, memory_mb: 256, disk_mb: 1024 } },
    { engine: "redis", name: "Redis", version: "8.10.3-alpine", versions: ["8.10.3-alpine"], image: "redis:8.10.3-alpine", service: "redis", port: 6379, template_id: "redis", template_revision: "rev-1", logical_backup: false },
  ],
};

function Harness() {
  const [engineId, setEngineId] = useState<DatabaseEngineId | "">("");
  const [version, setVersion] = useState("");
  return <DatabaseConfigure engineId={engineId} onEngine={setEngineId} version={version} onVersion={setVersion} />;
}

function renderConfigure() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness />
    </QueryClientProvider>,
  );
}

it("shows each variant's warning before it is chosen and the pinned image after", async () => {
  vi.mocked(request).mockResolvedValue(engines);
  const user = userEvent.setup();
  renderConfigure();
  await user.click(await screen.findByRole("radio", { name: /PostgreSQL/ }));
  expect(screen.getByText("Linux amd64 only. This pinned image contains PostgreSQL 18.6.")).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: /18\.7-alpine \(current\)/ })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: /18\.6-postgis3\.6 · PostGIS/ }));
  expect(screen.getByText("postgis/postgis:18-3.6@sha256:abc")).toBeInTheDocument();
  expect(screen.getByText("Needs at least 0.5 CPU, 256 MiB memory, and 1024 MiB disk.")).toBeInTheDocument();
});

it("offers no version choice for a single pinned version", async () => {
  vi.mocked(request).mockResolvedValue(engines);
  const user = userEvent.setup();
  renderConfigure();
  await user.click(await screen.findByRole("radio", { name: /Redis/ }));
  expect(screen.queryByRole("group", { name: "Version" })).not.toBeInTheDocument();
  expect(screen.getByText("redis:8.10.3-alpine")).toBeInTheDocument();
});

it("shows a retryable error when the engine catalogue is unavailable", async () => {
  vi.mocked(request).mockRejectedValue(new ApiError(503, "Catalogue unavailable"));
  renderConfigure();
  expect(await screen.findByText("Catalogue unavailable")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
});
