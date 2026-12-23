import { AbsoluteTime } from "../components/RelativeTime";
import { ConfigurationLinks } from "../components/ConfigurationLinks";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { Checkbox } from "../components/Checkbox";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { errorMessage, request } from "../api/client";
import { Button, Field, Notice, Section, SwitchField } from "../components/ui";
import { ConfirmDialog, Dialog } from "../components/ConfirmDialog";
import { UnsavedChangesGuard } from "../components/SaveBar";
import { formText } from "../lib/form-data";
import { useOnline } from "../lib/hooks";
import { can } from "../lib/permissions";
import { inputClass } from "../lib/styles";
import { useResource } from "./workload-detail";

interface Policy { enabled: boolean; hours: number; domain: string; service: string; port: number; environment?: Record<string,string> }
interface Preview { number: number; resource_id: string; revision: string; expires_at: string; closing: boolean; manually_stopped: boolean }
interface Data { policy: Policy; environment_keys: string[]; previews: Preview[] }

export function Previews() {
 const resource = useResource();
 const client = useQueryClient();
 const online = useOnline();
 const [closing, setClosing] = useState<number | null>(null);
 const path = `/api/workloads/${resource.id}/previews`;
 const key = ["previews", resource.id];
 const data = useQuery({ queryKey: key, queryFn: ({ signal }) => request<Data>("GET", path, undefined, signal), refetchInterval: 10000 });
 const close = useMutation({ mutationFn: (number: number) => request("DELETE", path, { number }), onSuccess: () => { setClosing(null); return client.invalidateQueries({ queryKey: key }); } });
 const deploy = useMutation({ mutationFn: (number: number) => request("POST", path, { number }), onSuccess: () => client.invalidateQueries({ queryKey: key }) });
 const editable = can(resource.permissions, "edit");
 return <div className="space-y-5">
  <Section title="Active previews">
   {data.isPending && <p role="status">Loading previews...</p>}
   {data.isError && <Notice tone="error">{errorMessage(data.error)}</Notice>}
   <ActivePreviews previews={data.data?.previews ?? []} editable={editable} online={online}
    deploying={deploy.isPending} closing={close.isPending} onDeploy={number => deploy.mutate(number)} onClose={setClosing} />
   {data.data?.previews.length === 0 && <p className="py-3 text-sm text-fg-muted">No previews yet.</p>}
  </Section>
  <Section width="form" title="Pull request previews" description="Deploy pull and merge requests from the repository connected through the GitHub App or a Git provider connection. Forks are never deployed. New commits refresh expiry; closing a PR, disabling previews or reaching expiry removes its containers and preview volumes.">
   <div className="space-y-4">
    <Notice tone="warn">Only enable this for trusted contributors. Containers share the worker's kernel; public previews also share the ingress network. Never supply production credentials. Preview data is temporary and deleted on close.</Notice>
    <p className="text-sm text-fg-muted">Each preview gets a separate environment, network and fresh named volumes. Production variables, hooks, secrets and shared networks are not copied. Maximum five previews per resource and four services per preview, capped at 1 CPU and 512 MiB per service. Each preview reserves 4 CPUs and 2 GiB against team quotas.</p>
    <p className="text-sm text-fg-muted">Compose must use the isolated subset: no host ports, bind mounts, external storage/networks, includes, env_file, privileged options or repository symlinks. Use explicit {"${NAME}"} variables from this page and $$ for shell variables. Runtime networks have no outbound access unless a service is attached to public ingress.</p>
    <p className="text-sm text-fg-muted">Existing GitHub Apps need Pull requests: read permission and the pull_request webhook subscription enabled on GitHub. GitLab, Gitea, Forgejo, Codeberg and Bitbucket Cloud connections need pull or merge request events selected in the connection's webhook. Existing open PRs start on their next push or reopen. Settings apply to future preview deployments; existing domains stay until close. Project-level edit permission is required to save.</p>
    <ConfigurationLinks resourceId={resource.id} pages={["source", "configuration-history"]} />
    {data.data && <PreviewSettings key={resource.id} data={data.data} resourceId={resource.id} editable={editable} online={online}
      onSave={async policy => {
        await request("PUT", path, policy);
        await client.invalidateQueries({ queryKey: key });
      }} />}
    {(close.isError || deploy.isError) && <Notice tone="error">{errorMessage(close.error ?? deploy.error)}</Notice>}
   </div>
  </Section>

  <ConfirmDialog open={closing !== null} title="Close preview and delete its data?" confirmLabel="Close preview" danger pending={close.isPending} onCancel={() => setClosing(null)} onConfirm={() => { if (closing !== null) close.mutate(closing); }}>The preview's containers and volumes will be deleted. Production data is not affected. {close.isError && <Notice tone="error">{errorMessage(close.error)}</Notice>}</ConfirmDialog>
 </div>;
}

function PolicyDetails({ policy, names }: { policy: Policy; names: string[] }) {
 return <div className="space-y-1 break-all text-[13px]">
  <p>{policy.enabled ? "Enabled" : "Disabled"} · Expiry after {policy.hours} hours</p>
  <p>{policy.domain ? `${policy.domain} · ${policy.service}:${policy.port}` : "No public route"}</p>
  <p className="text-xs text-fg-muted">Saved preview variables: {names.join(", ") || "none"}</p>
 </div>;
}

function PreviewForm({ policy, names, disabled, pending, onSave, onClose }: { onClose: () => void; policy: Policy; names: string[]; disabled: boolean; pending: boolean; onSave: (policy: Policy) => Promise<unknown> }) {
 const [initial] = useState({ policy, names });
 const stale = initial.policy !== policy || initial.names !== names;
 const [review, setReview] = useState<Policy | null>(null);
 const [replace, setReplace] = useState(false);
 const [variables, setVariables] = useState("");
 const [error, setError] = useState("");
 const [dirty, setDirty] = useState(false);
 function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault(); setError(""); const form = new FormData(event.currentTarget);
  if (disabled || stale || review) return;
  const parsed = replace ? parsePreviewVariables(variables) : undefined;
  if (parsed && "error" in parsed) {
   setError(parsed.error);
   return;
  }
  setReview({
   enabled: form.has("enabled"),
   hours: Number(form.get("hours")),
   domain: formText(form, "domain").trim(),
   service: formText(form, "service").trim(),
   port: Number(form.get("port")),
   ...(parsed ? { environment: parsed.values } : {}),
  });
 }
 async function save() {
  if (!review || disabled || stale) return;
  setError("");
  try { await onSave(review); } catch (cause) { setError(errorMessage(cause)); }
 }
 return <Dialog drawer open title={review ? "Review preview settings" : "Edit preview settings"} onClose={onClose}>
  <UnsavedChangesGuard dirty={dirty} />
  {stale && !pending && <Notice tone="warn">Preview settings changed. Close and reopen to review the latest settings.</Notice>}
  <form hidden={!!review} onChange={() => setDirty(true)} onSubmit={submit} className="space-y-3">
  <SwitchField id="preview-enabled" name="enabled" defaultChecked={policy.enabled} disabled={disabled} label="Enable trusted repository previews" />
  <div className="grid gap-3 sm:grid-cols-2">
   <Field id="preview-hours" label="Expiry after last push (hours)"><input id="preview-hours" name="hours" type="number" min={1} max={168} defaultValue={policy.hours} required disabled={disabled} className={inputClass} /></Field>
   <Field id="preview-domain" label="Preview domain suffix" optional hint="For example preview.example.com. Leave empty for no public route. Point wildcard DNS to this worker when using a suffix."><input id="preview-domain" name="domain" defaultValue={policy.domain} disabled={disabled} className={inputClass} /></Field>
   <Field id="preview-service" label="Public service" optional><input id="preview-service" name="service" defaultValue={policy.service} disabled={disabled} className={inputClass} /></Field>
   <Field id="preview-port" label="Public container port" optional><input id="preview-port" name="port" type="number" min={1} max={65535} defaultValue={policy.port || 3000} disabled={disabled} className={inputClass} /></Field>
  </div>
  <p className="text-xs text-fg-muted">Saved preview variables: {names.join(", ") || "none"}</p>
  <label className="flex items-center gap-2.5 text-[13px]"><Checkbox checked={replace} onChange={event => setReplace(event.target.checked)} disabled={disabled} />Replace preview variables</label>
  {replace && !review && <Field id="preview-variables" label="Preview variables" hint="NAME=value, one per line. Empty clears all saved values."><textarea id="preview-variables" value={variables} onChange={event => setVariables(event.target.value)} rows={4} disabled={disabled} className={inputClass} autoComplete="off" spellCheck={false} /></Field>}
  <div className="flex flex-wrap justify-end gap-2">
   <Button onClick={onClose}>Cancel</Button>
   <Button type="submit" variant="primary" disabled={disabled || stale}>Review settings</Button>
  </div>
  </form>
  {review && <div className="space-y-4">
   <PolicyReview review={review} policy={policy} names={names} />
   <div className="flex flex-wrap justify-end gap-2">
    <Button disabled={pending} onClick={() => { setReview(null); setError(""); }}>Back to edit</Button>
    <Button variant="primary" disabled={disabled || stale} pending={pending} onClick={() => void save()}>Save preview settings</Button>
   </div>
  </div>}
  {error && <Notice tone="error">{error}</Notice>}
 </Dialog>;
}

function ActivePreviews({
  previews,
  editable,
  online,
  deploying,
  closing,
  onDeploy,
  onClose,
}: {
  previews: Preview[];
  editable: boolean;
  online: boolean;
  deploying: boolean;
  closing: boolean;
  onDeploy: (number: number) => void;
  onClose: (number: number) => void;
}) {
  const [view, setView] = useState<"table" | "lifecycle">("table");
  const groups =
    view === "table"
      ? [{ label: "All previews", items: previews }]
      : [
          { label: "Active", items: previews.filter((item) => !item.closing && !item.manually_stopped) },
          { label: "Stopped", items: previews.filter((item) => !item.closing && item.manually_stopped) },
          { label: "Closing", items: previews.filter((item) => item.closing) },
        ];
  return (
    <>
      <ViewSwitcher
        label="Preview view"
        value={view}
        onChange={setView}
        options={[
          { value: "table", label: "Table" },
          { value: "lifecycle", label: "Lifecycle" },
        ]}
      />
      <div className={view === "table" ? "" : "grid gap-4 pt-4 lg:grid-cols-3"}>
        {groups.map((group) => (
          <div key={group.label} className="min-w-0">
            {view === "lifecycle" && (
              <>
                <h3 className="text-[13px] font-semibold">
                  {group.label} ({group.items.length})
                </h3>
                <p className="mt-1 text-xs text-fg-muted">
                  {group.label === "Closing"
                    ? "Cleanup must finish before removal."
                    : group.label === "Stopped"
                      ? "Pushes do not restart these previews. Expiry still applies."
                      : "A push redeploys the preview and resets its expiry."}
                </p>
              </>
            )}
            <ul className="divide-y divide-line">
              {group.items.map((preview) => (
                <PreviewItem
                  key={preview.number}
                  preview={preview}
                  showStatus={view === "table"}
                  editable={editable}
                  deployDisabled={!online || deploying}
                  closeDisabled={!online || closing}
                  onDeploy={onDeploy}
                  onClose={onClose}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </>
  );
}

function PreviewItem({
  preview,
  showStatus,
  editable,
  deployDisabled,
  closeDisabled,
  onDeploy,
  onClose,
}: {
  preview: Preview;
  showStatus: boolean;
  editable: boolean;
  deployDisabled: boolean;
  closeDisabled: boolean;
  onDeploy: (number: number) => void;
  onClose: (number: number) => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div>
        <Link to="/resources/$resourceId" params={{ resourceId: preview.resource_id }} className="text-sm underline underline-offset-4">
          PR #{preview.number}
        </Link>
        <span className="ml-2 font-mono text-xs text-fg-muted">{preview.revision.slice(0, 8)}</span>
        {showStatus && <p className="text-xs">{preview.closing ? "Closing" : preview.manually_stopped ? "Manually stopped" : "Active"}</p>}
        <p className="text-xs text-fg-muted">
          {preview.closing ? (
            "Cleanup must succeed before removal"
          ) : (
            <>
              Expires <time dateTime={preview.expires_at}><AbsoluteTime value={preview.expires_at} /></time>
            </>
          )}
        </p>
      </div>
      {editable && !preview.closing && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={deployDisabled} onClick={() => onDeploy(preview.number)}>
            {preview.manually_stopped ? "Resume preview" : "Deploy preview"}
          </Button>
          <Button size="sm" disabled={closeDisabled} onClick={() => onClose(preview.number)}>
            Close preview
          </Button>
        </div>
      )}
    </li>
  );
}

function parsePreviewVariables(variables: string): { values: Record<string, string> } | { error: string } {
  const environment = new Map<string, string>();
  for (const line of variables.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    const key = line.slice(0, at);
    if (at < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return { error: "Use one NAME=value per line." };
    if (environment.has(key)) return { error: `Duplicate variable: ${key}` };
    environment.set(key, line.slice(at + 1));
  }
  return { values: Object.fromEntries(environment) };
}

function PolicyReview({ review, policy, names }: { review: Policy; policy: Policy; names: string[] }) {
  return (
    <>
      <h3 className="font-semibold text-fg">Current settings</h3>
      <PolicyDetails policy={policy} names={names} />
      <h3 className="border-t border-line pt-3 font-semibold text-fg">Proposed settings</h3>
      <div className="break-all">
        <p>
          {review.enabled ? "Enabled" : "Disabled"} · Expiry after {review.hours} hours
        </p>
        <p>{review.domain ? `${review.domain} · ${review.service}:${review.port}` : "No public route"}</p>
        <p>
          {review.environment ? `Replace all preview variables with: ${Object.keys(review.environment).join(", ") || "none"}` : "Keep saved preview variables."}
        </p>
      </div>
      {policy.enabled && !review.enabled && <Notice tone="warn">Disabling previews removes their containers and volumes.</Notice>}
    </>
  );
}

function PreviewSettings({
  data,
  resourceId,
  editable,
  online,
  onSave,
}: {
  data: Data;
  resourceId: string;
  editable: boolean;
  online: boolean;
  onSave: (policy: Policy) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const save = useMutation({ gcTime: 0, mutationFn: onSave });
  return (
    <>
      <PolicyDetails policy={data.policy} names={data.environment_keys} />
      {editable && (
        <Button
          disabled={!online || save.isPending}
          onClick={() => {
            setSaved(false);
            setEditing(true);
          }}
        >
          Edit preview settings
        </Button>
      )}
      {editing && editable && (
        <PreviewForm
          key={resourceId}
          onClose={() => setEditing(false)}
          policy={data.policy}
          names={data.environment_keys}
          disabled={!editable || !online || save.isPending}
          pending={save.isPending}
          onSave={async (policy) => {
            setSaved(false);
            try {
              await save.mutateAsync(policy);
              setSaved(true);
              setEditing(false);
            } finally {
              save.reset();
            }
          }}
        />
      )}
      {saved && <Notice>Preview settings saved.</Notice>}
    </>
  );
}
