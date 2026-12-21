import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptySelection } from "../api/git-providers";
import type { Node, Route } from "../api/types";
import { transportRows } from "../lib/route-transports";
import { formValues, routeRows } from "../lib/workload-form";
import { configureErrors, emptyProvider, nodeRouteCheck, providerLink, submittedValues, validatePlacement } from "../lib/resource-creation";
import { CustomConfigureFields } from "./WorkloadForm";

vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a> }));
beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); disconnect = vi.fn(); }));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const git = { ...formValues(undefined), sourceKind: "git" as const, repository: "https://codeberg.org/acme/site.git", branch: "trunk", token: "typed-token", sshHostKey: "ssh-ed25519 AAAA" };
const chosen = { selection: { connectionId: 3, repositoryId: 9, branch: "trunk" }, automatic: false, reporting: true };

it("requires a provider repository and never sends typed credentials with it", () => {
  expect(configureErrors({ ...git, repository: "", branch: "" }, [], "provider", emptyProvider).errors.repository).toBe("Select a connection, repository and branch.");
  expect(configureErrors(git, [], "provider", { ...chosen, selection: { ...emptySelection, connectionId: 3 } }).errors.repository).toBe("Select a connection, repository and branch.");
  expect(configureErrors(git, [], "provider", chosen).errors).toEqual({});
  expect(submittedValues(git, "provider")).toMatchObject({ token: "", sshHostKey: "" });
  expect(submittedValues(git, "url")).toBe(git);
  expect(providerLink(git, "provider", chosen)).toEqual({ connection_id: 3, repository_id: 9, automatic: false, reporting: true });
  expect(providerLink(git, "url", chosen)).toBeUndefined();
  expect(providerLink({ ...git, sourceKind: "compose" }, "provider", chosen)).toBeUndefined();
});

it("leaves name and node to the Place step", () => {
  const { errors } = configureErrors({ ...formValues(undefined), compose: "services:\n  web:\n    image: nginx\n" }, []);
  expect(errors).toEqual({});
  expect(validatePlacement({ name: " ", placement: "", nodeId: "" })).toEqual({ name: "Enter a name.", placement: "Choose a project or environment.", nodeId: "Choose a ready node." });
  expect(validatePlacement({ name: "web", placement: "p1:", nodeId: "n1" })).toEqual({});
});

const node = (routeProtocol: number): Node => ({ id: "n1", name: "worker", address: "10.0.0.2", port: 22, state: "ready", mode: "ssh", last_checked_at: null, capabilities: { protocol: 1, os: "linux", arch: "amd64", docker: "", compose: "", ready: true, route_policies: true, route_protocol: routeProtocol } });

it("checks routes against the worker only once a node is chosen", () => {
  const timed = { domain: "app.example.com", service: "web", port: 8080, policy: { timeouts: { dial_seconds: 5 } } } satisfies Route;
  const tcp = { protocol: "tcp", domain: "", service: "db", port: 5432, policy: { listener: "pg", visibility: "tailscale" } } satisfies Route;
  const rows = routeRows([timed]);
  expect(configureErrors({ ...formValues(undefined), compose: "services: {}\n" }, rows).routeErrors).toEqual({});

  const blocked = nodeRouteCheck(rows, transportRows([tcp]), node(4));
  expect(blocked.routes).toBeUndefined();
  expect(Object.values(blocked.errors)).toEqual(expect.arrayContaining(["TCP and UDP routes need a newer worker on this node. Upgrade it and verify the node again."]));

  const served = nodeRouteCheck(rows, transportRows([tcp]), node(6));
  expect(served.errors).toEqual({});
  expect(served.routes).toEqual([timed, tcp]);
});

it("asks for a pinned host key instead of an access token for SSH repositories", () => {
  render(
    <CustomConfigureFields
      values={{ ...git, repository: "ssh://git@git.example.com/acme/site.git", token: "", sshHostKey: "" }}
      errors={{}}
      set={vi.fn()}
      routes={[]}
      routeErrors={{}}
      onRoutes={vi.fn()}
      access="url"
      onAccess={vi.fn()}
      provider={emptyProvider}
      onProvider={vi.fn()}
    />,
  );
  expect(screen.getByLabelText("Host public key")).toBeInTheDocument();
  expect(screen.queryByLabelText(/Access token/)).not.toBeInTheDocument();
  expect(screen.getByRole("radio", { name: /Git provider/ })).not.toBeChecked();
});
