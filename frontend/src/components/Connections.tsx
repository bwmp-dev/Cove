import { useMediaQuery } from "./useMediaQuery";
import { UnsavedChangesGuard } from "./SaveBar";
import { RegistryAssignments, RegistryUsage } from "./RegistryAssignments";
import { Link } from "@tanstack/react-router";
import { ViewSwitcher } from "./ViewSwitcher";
import { Select } from "./Select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState, type ReactNode, type FormEvent } from "react";
import { errorMessage, request } from "../api/client";
import { connectionsQuery, type Connection, type ConnectionKind, type Notification } from "../api/connections";
import type { Node } from "../api/types";
import { nodesQuery, workloadsQuery } from "../api/queries";
import { useOnline } from "../lib/hooks";
import { canManageTeamDestinations, currentTeam, managesTeam } from "../lib/permissions";
import { useSession } from "../lib/session";
import { isFormError, notificationFromForm, notificationTestDescription, providerLabel, providerSpec, routingSummary, type NotificationFormError } from "../lib/notifications";
import { b2PathError, storageFromForm, storageProtocols, storageSummary } from "../lib/storage";
import { choiceClass, inputClass, linkClass, listLinkClass } from "../lib/styles";
import { Checkbox } from "./Checkbox";
import { ConfirmDialog, Dialog } from "./ConfirmDialog";
import { NotificationFields } from "./NotificationFields";
import { Button, EmptyState, Field, LoadingRows, Notice, QueryError } from "./ui";

function ConnectionForm({ kind, initial, close, saved, stale }: { stale?: boolean; saved: (id: string) => void; kind: ConnectionKind; initial: Connection | null; close: () => void }) {
  const client = useQueryClient();
  const online = useOnline();
  const inline = kind === "registries" && !!initial;
  const [dirty, setDirty] = useState(false);
  const [protocol, setProtocol] = useState(initial?.storage?.protocol ?? "s3");
  const [notificationError, setNotificationError] = useState<NotificationFormError>();
  const [pathError, setPathError] = useState<string>();
  const save = useMutation({ gcTime: 0, mutationFn: (body: Omit<Connection, "id">) => request<{id:string}>(initial ? "PUT" : "POST", `/api/${kind}${initial ? `/${initial.id}` : ""}`, body), onSuccess: async result => { saved(result.id); await client.invalidateQueries({ queryKey: ["connections", kind] }); } });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stale) return;
    const data = new FormData(event.currentTarget);
    const text = (key: string) => { const value = data.get(key); return typeof value === "string" ? value : ""; };
    const body: Omit<Connection, "id"> = { name: text("name").trim() };
    if (kind === "registries") body.registry = { server: text("server").trim(), username: text("username"), password: text("password") };
    if (kind === "storage-locations") {
      body.storage = storageFromForm(protocol, text);
      const error = protocol === "b2" ? b2PathError(body.storage.path) : undefined;
      setPathError(error);
      if (error) {
        const control = event.currentTarget.elements.namedItem("path");
        if (control instanceof HTMLElement) control.focus();
        return;
      }
    }
    if (kind === "notifications") {
      const notification = notificationFromForm(data, initial?.notification);
      if (isFormError(notification)) {
        setNotificationError(notification);
        const control = event.currentTarget.elements.namedItem(notification.field);
        if (control instanceof HTMLElement) control.focus();
        return;
      }
      setNotificationError(undefined);
      body.notification = notification;
    }
    save.mutate(body, {onSuccess:close});
  }
  function field(name: string, label: string, value = "", secret = false, required = true, hint?: string, error?: string) {
    const id = `connection-${name}`;
    return <Field key={name} id={id} layout={inline ? "row" : undefined} label={label} hint={hint} error={error} optional={!required}><input className={inputClass} id={id} name={name} defaultValue={secret ? "" : value} type={secret ? "password" : "text"} autoComplete="off" required={required && !(secret && initial)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} /></Field>;
  }
  const label = kind === "registries" ? "registry" : kind === "notifications" ? "notification" : "storage location";
  const form = <form className="clear-both space-y-4 pt-3" onChange={() => setDirty(true)} onSubmit={submit}>
    {inline && <UnsavedChangesGuard dirty={dirty && !save.isSuccess} />}
    {kind === "storage-locations" && !initial && <p className="text-xs text-fg-muted">
      Choose a protocol and save the connection. Test from a worker before assigning backup policies.
    </p>}
    {kind === "registries" && !initial && <p className="text-xs text-fg-muted">
      Save the registry, then test from a worker and assign resources. Credentials are never shown again.
    </p>}
    {field("name", "Name", initial?.name)}
    {initial?.warning && <Notice tone="warn" title="Not an offsite copy">{initial.warning} Keep the private CA here if the endpoint uses one; certificate verification stays on.</Notice>}
    {initial && kind !== "notifications" && <p className="text-sm text-fg-muted">{protocol === "b2" ? "Leave the application key blank to keep it for the same bucket, path and key ID. Changing any of them requires the application key again." : "Leave secrets blank to keep them for the same destination and username. Changing the destination requires new credentials."}</p>}
    {kind === "registries" && <>{field("server", "Registry host", initial?.registry?.server, false, true, "For example ghcr.io, docker.io, or registry.example.com:5000. HTTPS is required.")}{field("username", "Username", initial?.registry?.username)}{field("password", "Password or access token", "", true)}</>}
    {kind === "storage-locations" && <>
      <Field id="connection-protocol" label="Protocol"><Select className={inputClass} id="connection-protocol" value={protocol} onChange={(e) => { setProtocol(e.target.value); setPathError(undefined); }}>{storageProtocols.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</Select></Field>
      {protocol === "b2" ? <Fragment key="b2">
        <Notice title="Requires upgraded workers">Backblaze B2 storage works only on workers that have been upgraded and verified. Upgrade and verify each worker before testing this location or running backups that use it.</Notice>
        {field("path", "Bucket and path", initial?.storage?.protocol === "b2" ? initial.storage.path : "", false, true, "Bucket name, optionally followed by a path, for example cove-backups/production. Cove adds a resource-specific directory. Backups are encrypted with the resource's backup password.", pathError)}
        <div className="grid gap-4 sm:grid-cols-2">
          {field("access_key", "Application key ID", initial?.storage?.protocol === "b2" ? initial.storage.access_key : "", false, true, "Shown when you create the application key in Backblaze.")}
          {field("secret_key", "Application key", "", true, true, "Stored encrypted and never shown again.")}
        </div>
      </Fragment> : <Fragment key="other">
      {field("endpoint", "Endpoint", initial?.storage?.endpoint, false, true, protocol === "sftp" ? "sftp://host:22" : protocol === "ftps" ? "ftps://host:21" : "https://host (include the base path for WebDAV)")}
      {field("path", protocol === "s3" ? "Bucket and path" : "Directory", initial?.storage?.path, false, true, "Cove adds a resource-specific directory. Backups are encrypted with the resource's backup password.")}
      {protocol === "s3" ? <>{field("access_key", "Access key", initial?.storage?.access_key)}{field("secret_key", "Secret key", "", true)}{field("region", "Region", initial?.storage?.region, false, false)}</> : <>{field("username", "Username", initial?.storage?.username)}{field("password", "Password", "", true)}</>}
      {protocol === "sftp" && field("host_key", "SSH host public key", initial?.storage?.host_key, false, true, "Verify this key with your server administrator. Example: ssh-ed25519 AAAA…")}
      {protocol !== "sftp" && <Field id="connection-ca" label="Private CA certificate" optional hint="PEM CA certificate for a private endpoint. Leave empty for public certificate authorities."><textarea id="connection-ca" name="ca_certificate" className={inputClass} rows={3} defaultValue={initial?.storage?.ca_certificate ?? ""} /></Field>}
      {protocol === "ftps" && <Field id="connection-tls" label="TLS mode"><Select id="connection-tls" name="tls_mode" className={inputClass} defaultValue={initial?.storage?.tls_mode ?? "explicit"}><option value="explicit">Explicit TLS (usually port 21)</option><option value="implicit">Implicit TLS (usually port 990)</option></Select></Field>}
      </Fragment>}
    </>}
    {kind === "notifications" && <NotificationFields initial={initial?.notification} error={notificationError} />}
    {stale && <Notice tone="warn">This registry has changed or was removed. Cancel and check its current settings before editing again.</Notice>}
    {save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
    <div className="flex gap-2"><Button type="submit" variant="primary" pending={save.isPending} disabled={!online || stale || (inline && !dirty)}>{inline ? "Save changes" : "Save"}</Button><Button onClick={close} disabled={save.isPending}>Cancel</Button></div>
  </form>;
  if (inline) return form;
  return <Dialog drawer open title={initial ? `Edit ${initial.name}` : "Add " + label} onClose={close}>{form}</Dialog>;
}

function NotificationTestNotice({ notification }: { notification: Notification }) {
  const description = notificationTestDescription(notification);
  if (providerSpec(notification.provider)?.incident) return <Notice tone="warn" title={`Testing creates a real ${providerLabel(notification.provider)} incident`}>{description}</Notice>;
  if (notification.owner) return <Notice title="The test goes to your own email address">{description}</Notice>;
  return <p className="text-sm text-fg-muted">{description}</p>;
}

interface TestResult { passed: boolean; from?: string }
function RecoverySteps({connection}: {connection: Connection}) {
  const storage = connection.storage;
  if (connection.managed_registry_id) return <ManagedConnectionNote registryId={connection.managed_registry_id} />;
  if (storage?.protocol === "b2") return <p>Check the bucket and path, confirm the application key has access and verify the worker supports Backblaze B2.</p>;
  return <div className="space-y-2">
    <h3 className="font-semibold text-fg">How to fix it</h3>
    <ol className="list-decimal space-y-2 pl-5">
      {storage ? <>
        <li>Check that the node can reach {storage.endpoint} and the account can list {storage.path}.</li>
        {storage.protocol === "sftp" ? <li>Confirm the SSH host key with the server administrator. Investigate unexpected changes before updating the saved key.</li> :
          <li>Check the server certificate and private CA. Verify {storage.protocol === "s3" ? "the bucket, region and access keys" : "the username and password"}.</li>}
        <li>Save any corrections and test again from the same node. A successful test alone cannot confirm writes or restores.</li>
      </> : <>
        <li>Check that the worker can reach {connection.registry?.server} over HTTPS.</li>
        <li>Confirm that {connection.registry?.username} is active and the token has pull access to the image repositories.</li>
        <li>Replace expired credentials, then run the test again before deploying.</li>
      </>}
    </ol>
  </div>;
}

function TestNodePicker({ storage, b2, readyCount, eligible, loaded, error, node, pending, onChange }: {
  storage: boolean;
  b2: boolean;
  readyCount: number;
  eligible: Node[];
  loaded: boolean;
  error: Error | null;
  node: string;
  pending: boolean;
  onChange: (id: string) => void;
}) {
  return <>
    <p className="text-sm text-fg-muted">
      Tests run from the selected node.{storage && " Preparing the storage helper for the first test can take up to three minutes."}
    </p>
    <Field id="test-node" label="Node">
      <Select id="test-node" className={inputClass} value={node} disabled={pending} onChange={(event) => onChange(event.target.value)}>
        <option value="">Select a node</option>
        {eligible.map((worker) => <option key={worker.id} value={worker.id}>{worker.name}</option>)}
      </Select>
    </Field>
    {b2 && loaded && eligible.length < readyCount && <Notice tone="warn">
      {eligible.length === 0 ? "No ready worker supports Backblaze B2 yet." : "Only upgraded workers are listed."} Upgrade and verify workers to test and back up to Backblaze B2 from them.
    </Notice>}
    {error && <Notice tone="error">{errorMessage(error)}</Notice>}
    {loaded && readyCount === 0 && <Notice>No ready worker supports connection tests. Verify or upgrade a worker and try again.</Notice>}
  </>;
}

function EditAfterTest({ kind, connection, edit }: { kind: ConnectionKind; connection: Connection; edit: () => void }) {
  if (kind === "notifications" || connection.managed_registry_id) return null;
  return <Button onClick={edit}>{kind === "registries" ? "Edit credentials" : "Edit location"}</Button>;
}

function ConnectionTest({ kind, connection, close, report, edit }: { edit: () => void; kind: ConnectionKind; connection: Connection; close: () => void; report: (result: TestResult) => void }) {
  const nodes = useQuery({ ...nodesQuery, enabled: kind !== "notifications" });
  const [node, setNode] = useState("");
  const online = useOnline();
  const b2 = connection.storage?.protocol === "b2";
  const ready = nodes.data?.filter((n) => n.state === "ready" && n.capabilities?.infrastructure) ?? [];
  const eligible = b2 ? ready.filter((n) => n.capabilities?.backblaze_b2) : ready;
  const from = eligible.find(item => item.id === node)?.name;
  const test = useMutation({
    onSuccess: () => report({passed:true, from}),
    onError: () => report({passed:false, from}),
    mutationFn: () => request("POST", `/api/${kind}/${connection.id}/test`, kind === "notifications" ? {} : { node_id: node }) });
  return <Dialog open drawer title={`Test ${connection.name}`} onClose={close}><div className="clear-both space-y-4 pt-3">
    {kind === "notifications" ? connection.notification && <NotificationTestNotice notification={connection.notification} /> : (
      <TestNodePicker
        storage={kind === "storage-locations"}
        b2={b2}
        readyCount={ready.length}
        eligible={eligible}
        loaded={nodes.isSuccess}
        error={nodes.error}
        node={node}
        pending={test.isPending}
        onChange={(id) => { test.reset(); setNode(id); }}
      />
    )}
    {test.isError && <Notice tone="error">{errorMessage(test.error)}</Notice>}
    {test.isSuccess && <Notice tone="success">Connection test succeeded.</Notice>}
    {test.isError && kind !== "notifications" && <RecoverySteps connection={connection} />}
    <div className="flex flex-wrap gap-2">
      {test.isError && <EditAfterTest kind={kind} connection={connection} edit={edit} />}
      <Button variant="primary" onClick={() => test.mutate()} pending={test.isPending} disabled={!online || (kind !== "notifications" && !from)}>
        {test.isError ? "Run test again" : "Run test"}
      </Button>
    </div>
  </div></Dialog>;
}

function RegistryWorkspace({ registries, current, results, select, editor, onEdit, onTest, onRemove, onAssign, deleting }: {
  registries: Connection[];
  current: Connection;
  results: Record<string, TestResult>;
  select: (id: string) => void;
  editor: ReactNode;
  onEdit?: () => void;
  onTest?: () => void;
  onRemove?: () => void;
  onAssign: () => void;
  deleting: boolean;
}) {
  const wide = useMediaQuery("(min-width: 1024px)");
  const [switching, setSwitching] = useState(false);
  const [search, setSearch] = useState("");
  const online = useOnline();
  const result = results[current.id];
  const matches = registries.filter(item => [item.name, item.registry?.server].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const directory = <div className="min-w-0 text-[13px]">
    <div className="pb-3">
      <input type="search" className={inputClass} aria-label="Search registries" placeholder="Search name or host" value={search} onChange={event => setSearch(event.target.value)} />
    </div>
    {matches.length === 0 && <p className="py-2 text-fg-muted">No matching registries.</p>}
    <ul className="divide-y divide-line">
      {matches.map(item => {
        const test = results[item.id];
        return <li key={item.id}>
          <button type="button" className="w-full rounded-md px-3 py-3 text-left hover:bg-raised aria-pressed:bg-raised"
            aria-pressed={current.id === item.id} disabled={!!editor} onClick={() => { select(item.id); setSwitching(false); }}>
            <span className="block break-words font-medium text-fg">{item.name}</span>
            <span className="block break-all text-xs text-fg-muted">{item.registry?.server}</span>
            {test && <span className={test.passed ? "text-xs text-ok" : "text-xs text-bad"}>{test.passed ? "Test passed" : "Test failed"}</span>}
          </button>
        </li>;
      })}
    </ul>
  </div>;
  return <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(13rem,1fr)_minmax(0,3fr)]">
    {wide ? <aside aria-label="Registries" className="min-w-0 border-r border-line pr-4">
      <h2 className="mb-3 text-sm font-semibold">Registries ({registries.length})</h2>
      {directory}
    </aside> : <Dialog drawer open={switching} title="Switch registry" onClose={() => setSwitching(false)}>
      <div className="clear-both pt-3">{directory}</div>
    </Dialog>}
    <section className="min-w-0 space-y-4 text-[13px]" aria-label="Registry settings">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-sm font-semibold">{current.name}</h2>
          <p className="break-all text-xs text-fg-muted">{current.registry?.server}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!wide && <Button size="sm" disabled={!!editor} onClick={() => {setSearch(""); setSwitching(true);}}>Switch</Button>}
          {onTest && !editor && <>
            <Button size="sm" disabled={!online} onClick={onTest}>Test connection</Button>
            {onEdit && <Button size="sm" disabled={!online} onClick={onEdit}>Edit</Button>}
          </>}
        </div>
      </div>
      {current.managed_registry_id && <ManagedConnectionNote registryId={current.managed_registry_id} />}
      {result && <Notice tone={result.passed ? "success" : "warn"} title={result.passed ? "Test passed" : "Test failed"}>
        Tested from {result.from} this visit.{!result.passed && " Image pulls may fail until the connection is restored."}
      </Notice>}
      {editor || <>
        <dl className="grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
          <div><dt className="text-xs text-fg-muted">Registry host</dt><dd className="break-all">{current.registry?.server}</dd></div>
          <div><dt className="text-xs text-fg-muted">Username</dt><dd className="break-all">{current.registry?.username}</dd></div>
          <div><dt className="text-xs text-fg-muted">Password or access token</dt><dd>Stored encrypted</dd></div>
        </dl>
        <RegistryUsage id={current.id} onAssign={onAssign} onRemove={onRemove} deleting={deleting} />
      </>}
    </section>
  </div>;
}

function notificationSummary(connection: Connection) {
  const notification = connection.notification;
  if (!notification) return "";
  const parts = [providerLabel(notification.provider)];
  if (notification.provider === "email") {
    if (notification.owner) parts.push("Resource owner");
    else if (notification.email) parts.push(notification.email);
  }
  parts.push(notification.enabled ? "Enabled" : "Disabled", routingSummary(notification));
  if (notification.target) parts.push(notification.target);
  if (notification.provider === "webhook" && notification.signing_secret_set) parts.push("Signed");
  return parts.join(" · ");
}

// Generated for a managed registry: only Cove changes or removes it, through the registry's own actions.
function ManagedConnectionNote({ registryId }: { registryId: string }) {
  return <p className="text-xs text-fg-muted">Managed by Cove for a managed registry. <a href={`#managed-registry-${registryId}`} className={linkClass}>View managed registry</a></p>;
}

export function Connections({ kind }: { kind: ConnectionKind }) {
  const session = useSession();
  const manager = kind === "notifications" ? canManageTeamDestinations(session) : Boolean(session?.is_admin) || managesTeam(currentTeam(session));
  const query = useQuery(connectionsQuery(kind));
  const client = useQueryClient();
  const online = useOnline();
  const [registryId, setRegistryId] = useState("");
  const [edit, setEdit] = useState<Connection | "new" | null>(null);
  const [test, setTest] = useState<Connection | null>(null);
  const [search, setSearch] = useState("");
  const [attention, setAttention] = useState(false);
  const [view, setView] = useState("directory");
  const [results, setResults] = useState<Record<string, TestResult>>({});
  const [remove, setRemove] = useState<Connection | null>(null);
  const deletion = useMutation({ mutationFn: (id: string) => request("DELETE", `/api/${kind}/${id}`), onSuccess: async () => { setRemove(null); await client.invalidateQueries({ queryKey: ["connections", kind] }); } });
  if (query.isPending) return <LoadingRows label="Loading connections" />;
  if (query.isError && !query.data) return <QueryError what="connections" error={query.error} onRetry={() => void query.refetch()} />;
  const filtered = query.data.filter(item => {
    if (attention && !item.warning && results[item.id]?.passed !== false) return false;
    return [item.name, item.registry?.server, item.storage?.endpoint, item.storage?.path].some(value => value?.toLowerCase().includes(search.trim().toLowerCase()));
  });
  const directory = kind === "registries" ? "Registries" : "Locations";
  const usage = kind === "registries" ? "Assign resources" : "Backup coverage";
  const editingRegistry = kind === "registries" && edit && edit !== "new" ? edit : null;
  const inline = !!editingRegistry;
  const registry = editingRegistry ?? (kind === "registries" ? query.data.find(item => item.id === registryId) ?? query.data[0] : undefined);
  const live = editingRegistry && query.data.find(item => item.id === editingRegistry.id);
  const stale = inline && (!manager || !live || !!live.managed_registry_id || live.name !== editingRegistry.name ||
    live.registry?.server !== editingRegistry.registry?.server || live.registry?.username !== editingRegistry.registry?.username);
  const editor = edit && <ConnectionForm key={edit === "new" ? "new" : edit.id} kind={kind}
    stale={stale} initial={edit === "new" ? null : edit} close={() => setEdit(null)}
    saved={id => {
      if (kind === "registries") setRegistryId(id);
      setResults(previous => {
        const next = {...previous};
        delete next[id];
        return next;
      });
    }} />;
  return <div className="min-w-0 space-y-4 px-4 pt-5 sm:px-6">
    {query.isRefetchError && <QueryError what="connections" error={query.error} onRetry={() => void query.refetch()} />}
    {!inline && editor}
    {test && <ConnectionTest kind={kind} connection={test} close={() => setTest(null)}
      edit={() => {setTest(null); setEdit(test);}}
      report={result => setResults(previous => ({...previous, [test.id]:result}))} />}
    {kind !== "notifications" && !inline && <ViewSwitcher label="Connection view" options={[
      {value:"directory",label:directory}, {value:"usage",label:usage},
    ]} value={view} onChange={setView} />}
    {view === "usage" && kind === "registries" ? <RegistryAssignments registries={query.data} initialTarget={registry?.id} /> :
      view === "usage" && kind === "storage-locations" ? <BackupCoverage connections={query.data} /> : <>
    {manager && !inline && <Button variant="primary" disabled={!online} onClick={() => setEdit("new")}>Add {kind === "registries" ? "registry" : kind === "notifications" ? "notification" : "storage location"}</Button>}
    {kind === "storage-locations" && query.data.length > 0 && <div className="flex flex-wrap items-center gap-3">
      <input type="search" className={inputClass + " max-w-md"} aria-label="Search connections" placeholder="Search name, endpoint or path" value={search} onChange={event => setSearch(event.target.value)} />
      <label className={choiceClass}><Checkbox checked={attention} onChange={event => setAttention(event.target.checked)} />Needs attention</label>
      {!filtered.length && <p className="pt-3 text-sm text-fg-muted">No matching connections.</p>}
    </div>}
    {deletion.isError && <Notice tone="error">{errorMessage(deletion.error)}</Notice>}
    {registry ? <RegistryWorkspace registries={query.data} current={registry} results={results} select={setRegistryId}
      editor={inline && editor} onEdit={manager && !registry.managed_registry_id ? () => setEdit(registry) : undefined} onTest={manager ? () => setTest(registry) : undefined}
      onRemove={manager && !registry.managed_registry_id ? () => setRemove(registry) : undefined} onAssign={() => setView("usage")} deleting={deletion.isPending} />
    : query.data.length === 0 ? <EmptyState title="No connections yet">{manager ? "Add a connection for this team." : "A team administrator can add connections."}</EmptyState> : <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
      {filtered.map(connection => {
        const result = results[connection.id];
        return <li key={connection.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <h2 className="break-words text-sm font-medium">{connection.name}</h2>
            <p className="break-all text-xs text-fg-muted">
              {connection.storage ? storageSummary(connection.storage) : notificationSummary(connection)}
            </p>
            {connection.warning && <p className="mt-1 text-xs text-warn">{connection.warning}</p>}
            {result && <p className={result.passed ? "text-xs text-ok" : "text-xs text-bad"}>
              {result.passed ? "Test passed" : "Test failed"}{result.from && " from " + result.from} this visit
            </p>}
          </div>
          {manager && <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!online} onClick={() => setTest(connection)}>Test</Button>
            <Button size="sm" disabled={!online} onClick={() => setEdit(connection)}>Edit</Button>
            <Button size="sm" disabled={!online || deletion.isPending} onClick={() => setRemove(connection)}>Delete</Button>
          </div>}
        </li>;
      })}
    </ul>}
    </>}
    <ConfirmDialog open={remove !== null} title={`Delete ${remove?.name ?? "connection"}?`} confirmLabel="Delete" danger onCancel={() => setRemove(null)} onConfirm={() => { if (remove) deletion.mutate(remove.id); }}>Connections in use by a resource cannot be deleted. Removing a notification also removes its delivery history.</ConfirmDialog>
  </div>;
}

function BackupCoverage({connections}: {connections: Connection[]}) {
  const resources = useQuery(workloadsQuery);
  const [limit, setLimit] = useState(10);
  const [search, setSearch] = useState("");
  if (resources.isPending) return <LoadingRows label="Loading resources" />;
  if (resources.isError) return <QueryError what="resources" error={resources.error} onRetry={() => void resources.refetch()} />;
  const rows = resources.data.filter(item => [item.name, item.project, item.environment].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  return <div className="space-y-3">
    <Field label="Find resources" id="usage-search">
      <input className={inputClass} id="usage-search" type="search" value={search} onChange={event => {setSearch(event.target.value); setLimit(10);}} />
    </Field>
    <p className="text-xs text-fg-muted">Open a resource to change its backup policy. Same-node storage is not an offsite backup.</p>
    {rows.length === 0 && <p className="text-sm">No matching resources.</p>}
    <ul className="divide-y divide-line">
      {rows.slice(0, limit).map(resource => <li key={resource.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px]">
        <div className="min-w-0">
          <Link className={listLinkClass} to="/resources/$resourceId/backups" params={{resourceId:resource.id}}>
            {resource.name}
          </Link>
          <p className="text-xs text-fg-muted">{resource.project} / {resource.environment ?? "Project resources"}</p>
        </div>
        <ResourceDestination id={resource.id} connections={connections} />
      </li>)}
    </ul>
    {rows.length > limit && <Button onClick={() => setLimit(limit + 10)}>Show more</Button>}
  </div>;
}

function ResourceDestination({id, connections}: {id:string; connections: Connection[]}) {
  const query = useQuery({
    queryKey: ["backup-policy", id],
    queryFn: ({ signal }) => request<{backup: {storage_id?:string} | null}>("GET",
      `/api/workloads/${id}/backup-policy`, undefined, signal),
    retry: false,
  });
  if (query.isPending) return <span>Checking</span>;
  if (query.isError) return <Button size="sm" pending={query.isFetching} onClick={() => void query.refetch()}>Unavailable, retry</Button>;
  const key = query.data.backup?.storage_id;
  if (!key) return <span className="text-fg-muted">{query.data.backup ? "Local or custom S3" : "No backup policy"}</span>;
  const destination = connections.find(item => item.id === key);
  return <span className="break-words">{destination?.name ?? "Unavailable connection"}{destination?.warning && <span className="block text-xs text-warn">{destination.warning}</span>}</span>;
}
