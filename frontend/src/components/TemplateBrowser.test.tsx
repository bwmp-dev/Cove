import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, request } from "../api/client";
import { entryKey, type TemplateCatalogue, type TemplateEntry } from "../api/templates";
import { templateEntry } from "../test/templates";
import { TemplateChooser, TemplateConfigure } from "./TemplateBrowser";
import { templateSetup } from "../lib/templates";

vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), request: vi.fn() }));

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); disconnect = vi.fn(); }));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function catalogue(): TemplateCatalogue {
  return {
    schema_version: 1,
    can_manage_team: false,
    templates: [
      templateEntry({ id: "postgres", name: "PostgreSQL", category: "Databases", description: "Relational database." }),
      templateEntry({ id: "garage", name: "Garage", category: "Storage", web: { route: true, service: "garage", port: 3900, url_variable: "" } }),
      templateEntry({ id: "dozzle", name: "Dozzle", category: "Observability", capabilities: ["docker_socket"], web: { route: false, service: "dozzle", port: 8080, url_variable: "" } }),
    ],
  };
}

function renderChooser(get: () => Promise<unknown> = () => Promise.resolve(catalogue())) {
  vi.mocked(request).mockImplementation(() => get());
  const onSelect = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TemplateChooser selected="builtin::garage" onSelect={onSelect} />
    </QueryClientProvider>,
  );
  return onSelect;
}

it("lists the server catalogue with category counts, access labels and filters", async () => {
  const user = userEvent.setup();
  const onSelect = renderChooser();
  expect(await screen.findByRole("button", { name: /PostgreSQL/ })).toBeInTheDocument();
  expect(screen.getByText("3 templates")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Template category" })).toHaveTextContent("All 3Databases 1Observability 1Storage 1");
  expect(screen.getByRole("button", { name: /Dozzle/ })).toHaveTextContent("Host access");
  expect(screen.getByRole("button", { name: /Garage/ })).toHaveTextContent("Public route");
  fireEvent.click(screen.getByRole("button", { name: /Storage 1/ }));
  expect(screen.getByText("1 of 3 templates")).toBeInTheDocument();
  await user.click(screen.getByRole("combobox", { name: "Category" }));
  await user.click(screen.getByRole("option", { name: "All categories" }));
  fireEvent.change(screen.getByPlaceholderText("Search templates"), { target: { value: "nothing" } });
  expect(screen.getByText("No matching templates")).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Reset filters" })[0]!);
  fireEvent.click(screen.getByRole("button", { name: /PostgreSQL/ }));
  expect(onSelect).toHaveBeenCalledWith(entryKey(catalogue().templates[0]!));
});

it("shows a retryable error when the catalogue is unavailable", async () => {
  renderChooser(() => Promise.reject(new ApiError(503, "Template catalogue unavailable")));
  expect(await screen.findByText("Could not load the template catalogue")).toBeInTheDocument();
  expect(screen.getByText("Template catalogue unavailable")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
});

function renderConfigure(entry: TemplateEntry) {
  render(<TemplateConfigure entry={entry} canManage={false} setup={templateSetup(entry.template)} errors={{}} onSetup={vi.fn()} onChangeTemplate={vi.fn()} />);
}

it("names the template source separately from the upstream project link", () => {
  renderConfigure(
    templateEntry(
      { id: "wiki", name: "Wiki", source: "https://github.com/example/wiki" },
      { origin: "repository", repository_id: "repo-1", repository_name: "Community templates", repository_url: "https://git.example.com/templates.git" },
    ),
  );
  expect(screen.getByText("Community templates")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "https://git.example.com/templates.git" })).toHaveAttribute("href", "https://git.example.com/templates.git");
  expect(screen.getByRole("link", { name: "https://github.com/example/wiki" })).toHaveAttribute("href", "https://github.com/example/wiki");
  expect(screen.getByText("Provided by")).toBeInTheDocument();
});

it("shows no template source for built-in templates and explains missing runtime checks", () => {
  renderConfigure(templateEntry({ name: "Dozzle" }, { warnings: ["Requires docker_socket access."], validation: { compose_sha256: "", schema_validated: true, compose_config: false, runtime: "config_only", checked_at: "", message: "" } }));
  expect(screen.getByText("Upstream")).toBeInTheDocument();
  expect(screen.queryByText("Provided by")).not.toBeInTheDocument();
  expect(screen.getByText("Requires docker_socket access.")).toBeInTheDocument();
  expect(screen.getByText(/no runtime check for this revision/)).toBeInTheDocument();
});

it("explains a template that left the catalogue", () => {
  render(<TemplateConfigure entry={undefined} canManage={false} setup={{ values: {}, hostname: "", acknowledged: false }} errors={{}} onSetup={vi.fn()} onChangeTemplate={vi.fn()} />);
  expect(screen.getByText("This template is no longer in the catalogue")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Change template" })).toBeInTheDocument();
});
