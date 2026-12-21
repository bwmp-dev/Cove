import { ChoiceGroup, type Choice } from "./ChoiceGroup";
import { ResourcePlacement } from "./ResourcePlacement";
import { PlacementAdvice } from "./PlacementAdvice";
import { Link } from "@tanstack/react-router";
import { useId, useState, type ReactNode } from "react";
import type { Project } from "../api/projects";
import type { Node } from "../api/types";
import { formatBytes } from "../lib/format";
import { byteLength, composeLimit, isSSHRepository, type EnvRow, type RouteRow, type SourceKind, type WorkloadFormErrors, type WorkloadFormValues } from "../lib/workload-form";
import { transportOf, transportSummary, transportTargets, type TransportRow } from "../lib/route-transports";
import { ComposeEditor } from "./ComposeEditor";
import { EnvironmentEditor } from "./EnvironmentEditor";
import { RouteEditor } from "./RouteEditor";
import type { ConfigureErrors, PlacementErrors, PlacementValues, ProviderState, RepositoryAccess } from "../lib/resource-creation";
import { NodeStateLabel } from "./status";
import { Button, Field, Notice, Subsection, SwitchField } from "./ui";
import { GitProviderPicker } from "./GitProviderPicker";
import { automaticDescription, reportingDescription, type ProviderRepository, type ProviderSelection } from "../api/git-providers";
import { buttonClass, choiceClass, describedBy, inputClass } from "../lib/styles";
import { Trash2 } from "lucide-react";

const kindChoices: Choice<"service" | "job">[] = [
  { value: "service", label: "Service", description: "Long-running containers that stay up after deploy." },
  { value: "job", label: "Job", description: "Runs to completion on each deploy; exit code 0 means success." },
];

const sourceChoices: Choice<SourceKind>[] = [
  { value: "compose", label: "Compose file", description: "Paste the Compose YAML directly." },
  { value: "git", label: "Git repository", description: "Clone a branch over HTTPS on each deploy." },
];

export type SetValue = <K extends keyof WorkloadFormValues>(key: K, value: WorkloadFormValues[K]) => void;

export function TypeFields({ values, errors, set, kindHint }: { values: WorkloadFormValues; errors: WorkloadFormErrors; set: SetValue; kindHint?: ReactNode }) {
  const id = useId();
  return (
    <>
      <ChoiceGroup legend="Resource type" name={`${id}-kind`} value={values.kind} choices={kindChoices} onChange={(value) => set("kind", value)} />
      {kindHint && <p className="-mt-3 text-xs text-fg-muted">{kindHint}</p>}
      {values.kind === "job" && (
        <Field
          id={`${id}-job`}
          label="Job service"
          error={errors.jobService}
          hint="The Compose service whose exit code decides whether the run succeeded. Start and restart do not apply to jobs; deploy runs the job again."
        >
          <input
            id={`${id}-job`}
            className={`${inputClass} font-mono sm:max-w-xs`}
            value={values.jobService}
            onChange={(event) => set("jobService", event.target.value)}
            placeholder="migrate"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={errors.jobService ? true : undefined}
            aria-describedby={describedBy(`${id}-job`, errors.jobService, true)}
          />
        </Field>
      )}
    </>
  );
}

// The pin is supplied by the operator; Cove never discovers or trusts a host key on first use.
export function HostKeyField({ id, value, error, onChange }: { id: string; value: string; error?: string; onChange: (value: string) => void }) {
  return (
    <Field id={id} label="Host public key" error={error} hint="One line from the Git host, such as ssh-ed25519 AAAA…. Check it against the fingerprints your Git host publishes. Deployments refuse any other host key.">
      <textarea
        id={id}
        className={`${inputClass} font-mono break-all`}
        rows={2}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="ssh-ed25519 AAAA…"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, true)}
      />
    </Field>
  );
}

// `access` chooses how the repository is reached; `provider` replaces the repository URL, branch and
// credential fields when a Git provider connection supplies them.
export function SourceFields({ values, errors, set, tokenHint, tokenSaved = false, access, provider }: { values: WorkloadFormValues; errors: WorkloadFormErrors; set: SetValue; tokenHint: string; tokenSaved?: boolean; access?: ReactNode; provider?: ReactNode }) {
  const id = useId();
  const [revealToken, setRevealToken] = useState(false);
  const composeBytes = byteLength(values.compose);
  const ssh = !provider && isSSHRepository(values.repository);
  const composeEditor = (
    <Field id={`${id}-compose`} label="Compose file" error={errors.compose} hint={`${formatBytes(composeBytes)} of ${formatBytes(composeLimit())}`}>
      <ComposeEditor
        id={`${id}-compose`}
        labelId={`${id}-compose-label`}
        value={values.compose}
        onChange={(value) => set("compose", value)}
        placeholder={'services:\n  web:\n    image: nginx:1.27\n    ports:\n      - "80:80"'}
        invalid={Boolean(errors.compose)}
        describedBy={describedBy(`${id}-compose`, errors.compose, true)}
      />
    </Field>
  );
  return (
    <>
      <ChoiceGroup legend="Compose source" name={`${id}-source`} value={values.sourceKind} choices={sourceChoices} onChange={(value) => set("sourceKind", value)} />
      {values.sourceKind === "compose" ? composeEditor : (
        <>
          {access}
          {provider ?? <Field id={`${id}-repo`} label="Repository URL" error={errors.repository} hint="HTTPS, or ssh://user@host/path to deploy with an SSH deploy key. Do not include credentials in the URL.">
            <input
              id={`${id}-repo`}
              className={`${inputClass} font-mono`}
              value={values.repository}
              onChange={(event) => set("repository", event.target.value)}
              placeholder="https://github.com/acme/app.git"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={errors.repository ? true : undefined}
              aria-describedby={describedBy(`${id}-repo`, errors.repository, true)}
            />
          </Field>}
          <ChoiceGroup legend="Deployment configuration" name={`${id}-git-compose`} value={values.inlineCompose ? "panel" : "repository"} choices={[
            { value: "repository", label: "File in repository", description: "Use the Compose file committed with your code." },
            { value: "panel", label: "Manage in Cove", description: "Keep Compose here and build from the checked-out repository. Previews require a repository file." },
          ]} onChange={(value) => set("inlineCompose", value === "panel")} />
          <div className="grid gap-5 sm:grid-cols-2">
            {!provider && <Field id={`${id}-branch`} label="Branch" error={errors.branch}>
              <input
                id={`${id}-branch`}
                className={`${inputClass} font-mono`}
                value={values.branch}
                onChange={(event) => set("branch", event.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={errors.branch ? true : undefined}
                aria-describedby={describedBy(`${id}-branch`, errors.branch)}
              />
            </Field>}
            {!values.inlineCompose && <Field id={`${id}-path`} label="Compose file path" error={errors.composePath} hint="Relative to the repository root.">
              <input
                id={`${id}-path`}
                className={`${inputClass} font-mono`}
                value={values.composePath}
                onChange={(event) => set("composePath", event.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={errors.composePath ? true : undefined}
                aria-describedby={describedBy(`${id}-path`, errors.composePath, true)}
              />
            </Field>}
          </div>
          {values.inlineCompose && composeEditor}
          <Field id={`${id}-watch`} label="Watch paths" optional error={errors.watchPaths} hint="One repository-relative pattern per line. Supports *, **, ?, and ! exclusions; last match wins. Empty deploys every push. Unknown changes still deploy. Manual deployments are unaffected. Ordered sequences run together when any member matches.">
            <textarea id={`${id}-watch`} className={`${inputClass} font-mono`} rows={3} aria-invalid={errors.watchPaths ? true : undefined} aria-describedby={describedBy(`${id}-watch`, errors.watchPaths, true)} value={values.watchPaths ?? ""} onChange={(event) => set("watchPaths", event.target.value)} spellCheck={false} />
          </Field>
          {ssh && (
            <>
              <HostKeyField id={`${id}-host-key`} value={values.sshHostKey} error={errors.sshHostKey} onChange={(value) => set("sshHostKey", value)} />
              <p className="text-xs text-fg-muted">Deployments authenticate with a read-only deploy key that Cove generates for this resource. Once the source is saved, create the key under SSH deploy key on the Source page and add its public key to the repository.</p>
            </>
          )}
          {!provider && (!ssh || values.token !== "") && <Field id={`${id}-token`} label="Access token" optional error={errors.token} hint={tokenHint}>
            <div className="flex gap-2">
              <input
                id={`${id}-token`}
                className={`${inputClass} font-mono`}
                type={revealToken ? "text" : "password"}
                value={values.token}
                onChange={(event) => set("token", event.target.value)}
                placeholder={tokenSaved ? "Saved token kept" : ""}
                autoComplete="off"
                spellCheck={false}
                data-1p-ignore
                data-lpignore="true"
                aria-invalid={errors.token ? true : undefined}
                aria-describedby={describedBy(`${id}-token`, errors.token, true)}
              />
              <Button variant="ghost" onClick={() => setRevealToken((value) => !value)} aria-pressed={revealToken}>
                {revealToken ? "Hide" : "Show"}
              </Button>
            </div>
          </Field>}
        </>
      )}
    </>
  );
}

const accessChoices: Choice<RepositoryAccess>[] = [
  { value: "url", label: "Repository URL", description: "HTTPS with an optional access token, or SSH with a deploy key." },
  { value: "provider", label: "Git provider", description: "Choose a repository from a GitLab, Gitea, Forgejo, Codeberg or Bitbucket Cloud connection." },
];

function ProviderFields({ selection, errors, automatic, reporting, onSelection, onRepository, onAutomatic, onReporting }: {
  selection: ProviderSelection;
  errors: WorkloadFormErrors;
  automatic: boolean;
  reporting: boolean;
  onSelection: (selection: ProviderSelection) => void;
  onRepository: (repository: ProviderRepository | undefined) => void;
  onAutomatic: (value: boolean) => void;
  onReporting: (value: boolean) => void;
}) {
  const id = useId();
  const error = errors.repository ?? errors.branch;
  return (
    <div className="space-y-4">
      <GitProviderPicker value={selection} onChange={onSelection} onRepository={onRepository} />
      {error && <p role="alert" className="text-xs text-bad">{error}</p>}
      <SwitchField id={`${id}-automatic`} checked={automatic} onChange={(event) => onAutomatic(event.target.checked)} label="Deploy pushes automatically" description={automaticDescription} />
      <SwitchField id={`${id}-reporting`} checked={reporting} onChange={(event) => onReporting(event.target.checked)} label="Report deployments" description={reportingDescription} />
    </div>
  );
}

// Listeners exist only on the node and are chosen per resource, so template TCP and UDP routes are created exactly as the
// template defines them and edited on the Domains page afterwards. The control plane checks their listeners.
export function TemplateTransports({ rows, errors, onRemove }: { rows: TransportRow[]; errors: Record<string, string>; onRemove: (id: string) => void }) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-2 border-t border-line pt-4">
      <h3 id={`${id}-title`} className="text-[13px] font-semibold text-fg">
        TCP and UDP routes from the template
      </h3>
      <p className="text-xs text-fg-muted">Created with the resource as listed. Change their listeners and visibility on the resource&apos;s Domains page once it exists. The worker on the selected node must support TCP and UDP routes.</p>
      {errors.transports && <p role="alert" className="text-xs text-bad">{errors.transports}</p>}
      <ul aria-label="TCP and UDP routes from the template" className="divide-y divide-line">
        {rows.map((row, index) => {
          const route = transportOf(row);
          const messages = Object.entries(errors).filter(([key]) => key === row.id || key.startsWith(`${row.id}.`));
          return (
            <li key={row.id} className="flex items-start gap-2 py-2">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[13px] text-fg">{transportSummary(route)}</p>
                <p className="font-mono text-xs break-all text-fg-muted">{transportTargets(route)}</p>
                {messages.map(([key, message]) => (
                  <p key={key} className="text-xs text-bad">
                    {message}
                  </p>
                ))}
              </div>
              <Button variant="ghost" size="sm" className="px-2" aria-label={`Remove ${route.protocol === "udp" ? "UDP" : "TCP"} route ${row.listener || index + 1}`} title="Remove route" onClick={() => onRemove(row.id)}>
                <Trash2 aria-hidden className="size-3.5" />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface CustomConfigureProps {
  values: WorkloadFormValues;
  errors: ConfigureErrors;
  set: SetValue;
  routes: RouteRow[];
  routeErrors: Record<string, string>;
  onRoutes: (routes: RouteRow[]) => void;
  access: RepositoryAccess;
  onAccess: (access: RepositoryAccess) => void;
  provider: ProviderState;
  onProvider: (provider: ProviderState) => void;
}

// The Compose or Git configuration of a resource that is not created from a template.
export function CustomConfigureFields({ values, errors, set, routes, routeErrors, onRoutes, access, onAccess, provider, onProvider }: CustomConfigureProps) {
  const id = useId();
  return (
    <div className="divide-y divide-line">
      <Subsection title="Type" description="Decides how deploys are run and how their results are reported.">
        <TypeFields values={values} errors={errors} set={set} />
      </Subsection>
      <Subsection title="Source">
        <SourceFields
          values={values}
          errors={errors}
          set={set}
          tokenHint="Needed for private repositories. Stored encrypted and never shown again."
          access={<ChoiceGroup legend="Repository access" name={`${id}-access`} value={access} choices={accessChoices} onChange={onAccess} />}
          provider={
            access === "provider" ? (
              <ProviderFields
                selection={provider.selection}
                errors={errors}
                automatic={provider.automatic}
                reporting={provider.reporting}
                onSelection={(selection) => {
                  onProvider({ ...provider, selection });
                  set("branch", selection.branch);
                }}
                onRepository={(repository) => set("repository", repository?.clone_url ?? "")}
                onAutomatic={(automatic) => onProvider({ ...provider, automatic })}
                onReporting={(reporting) => onProvider({ ...provider, reporting })}
              />
            ) : undefined
          }
        />
      </Subsection>
      {values.kind === "service" && (
        <Subsection
          title="Routes"
          description="The worker serves HTTPS directly. Point DNS at the chosen node and make ports 80 and 443 available; deployment provisions a managed Traefik proxy. Existing services occupying those ports are not replaced. To serve a certificate you provide, upload it on the resource's Domains page after creating it. TCP and UDP routes are also added there, once the resource exists."
        >
          <RouteEditor routes={routes} errors={routeErrors} onChange={onRoutes} />
        </Subsection>
      )}
      <Subsection title="Environment" description="Delivered to Compose on the node at deploy time. Values are encrypted at rest and never shown again after saving.">
        <EnvironmentEditor rows={values.environment ?? []} errors={errors.rows} onChange={(rows: EnvRow[]) => set("environment", rows)} />
        {errors.environment && <p className="text-xs text-bad">{errors.environment}</p>}
      </Subsection>
    </div>
  );
}

interface PlacementFieldsProps {
  values: PlacementValues;
  errors: PlacementErrors;
  onChange: (values: PlacementValues) => void;
  nodes: Node[];
  projects: Project[];
  // What the chosen node needs, such as "0.25 CPU · 512 MiB memory".
  requirement?: string;
  hosts: string[];
  // Node-dependent route checks, shown below the node choice.
  children?: ReactNode;
}

// Name, project placement and node, shared by every kind of new resource.
export function PlacementFields({ values, errors, onChange, nodes, projects, requirement, hosts, children }: PlacementFieldsProps) {
  const id = useId();
  const set = <K extends keyof PlacementValues>(key: K, value: PlacementValues[K]) => onChange({ ...values, [key]: value });
  const readyNodes = nodes.filter((node) => node.state === "ready");
  const ordered = [...readyNodes, ...nodes.filter((node) => node.state !== "ready")];
  const chosen = nodes.find((node) => node.id === values.nodeId);
  const [projectId = "", environmentId = ""] = values.placement.split(":");
  return (
    <div className="divide-y divide-line">
      <Subsection>
        <Field id={`${id}-name`} label="Name" error={errors.name}>
          <input
            id={`${id}-name`}
            className={inputClass}
            value={values.name}
            onChange={(event) => set("name", event.target.value)}
            maxLength={120}
            autoComplete="off"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={describedBy(`${id}-name`, errors.name)}
          />
        </Field>
        <div>
          <ResourcePlacement projects={projects} value={values.placement} onChange={(placement) => set("placement", placement)} />
          {errors.placement && <p className="mt-1.5 text-xs text-bad">{errors.placement}</p>}
        </div>
      </Subsection>
      <Subsection>
        {readyNodes.length === 0 ? (
          <Notice
            tone="warn"
            title="No ready nodes"
            action={
              <Link to="/nodes" className={buttonClass("secondary")}>
                Open nodes
              </Link>
            }
          >
            A resource needs a node that has passed SSH verification with Docker Compose available.
          </Notice>
        ) : (
          <fieldset aria-invalid={errors.nodeId ? true : undefined} aria-describedby={`${id}-node-hint${errors.nodeId ? ` ${id}-node-error` : ""}`}>
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3">
              <legend className="text-[13px] font-medium text-fg">Node</legend>
              {requirement && <span className="text-xs text-fg-muted">Needs {requirement}</span>}
            </div>
            <p id={`${id}-node-hint`} className="mb-2 text-xs text-fg-muted">
              The Compose stack runs entirely on this node, and its data is stored there.
            </p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {ordered.map((node) => (
                <label key={node.id} className={choiceClass}>
                  <input type="radio" name={`${id}-node`} value={node.id} checked={values.nodeId === node.id} disabled={node.state !== "ready"} onChange={() => set("nodeId", node.id)} className="accent-fg" />
                  <span className="min-w-0 flex-1 truncate font-medium text-fg" title={node.name}>
                    {node.name}
                  </span>
                  <NodeStateLabel state={node.state} />
                </label>
              ))}
            </div>
            {errors.nodeId && (
              <p id={`${id}-node-error`} className="mt-1.5 text-xs text-bad">
                {errors.nodeId}
              </p>
            )}
          </fieldset>
        )}
        {values.placement && readyNodes.length > 0 && <PlacementAdvice key={values.placement} projectId={projectId} environmentId={environmentId} selectedNodeId={values.nodeId} />}
        {hosts.length > 0 && (
          <p className="text-xs text-fg-muted">
            Point <span className="font-mono break-all text-fg">{hosts.join(", ")}</span> at {chosen ? <span className="text-fg">{chosen.name}</span> : "the chosen node"} before deploying.
          </p>
        )}
      </Subsection>
      {children && <Subsection>{children}</Subsection>}
    </div>
  );
}
