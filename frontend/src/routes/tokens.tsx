import { ViewSwitcher } from "../components/ViewSwitcher";
import { BookOpen, KeyRound } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { ApiKeyList, CreateApiKey } from "../components/ApiKeys";
import { Select } from "../components/Select";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { request, errorMessage } from "../api/client";
import type { WorkloadSummary } from "../api/types";
import { workloadsQuery } from "../api/queries";
import { FilterSelect, FilterToolbar, NoMatches } from "../components/FilterToolbar";
import { ConfirmDialog, Dialog } from "../components/ConfirmDialog";
import { CopyButton } from "../components/CopyButton";
import { Button, Field, LoadingRows, Notice, PageHeader, Section } from "../components/ui";
import { useNow, useOnline } from "../lib/hooks";
import { buttonClass, inputClass, tableHeadClass, tableRowClass } from "../lib/styles";
import { AbsoluteTime } from "../components/RelativeTime";
import { can } from "../lib/permissions";

interface Token {
  id: string;
  name: string;
  workload_id: string;
  permission: "read" | "operate";
  expires_at: string;
}
const permissionLabels: Record<Token["permission"], string> = { read: "Read", operate: "Read and operate" };
const tokenKey = ["tokens"] as const;

function TokenPermission({ permission, onChange, locked, canOperate, hasResource }: {
  permission: string;
  onChange: (permission: string) => void;
  locked: boolean;
  canOperate: boolean;
  hasResource: boolean;
}) {
  return (
    <Field
      id="token-permission"
      label="Permission"
      hint={
        canOperate || !hasResource
          ? "Operate also permits deploy, rollback, start, stop, restart and cancellation. Neither permission allows editing configuration or managing nodes or tokens."
          : "Your access to this resource is read-only, so tokens for it can only read."
      }
    >
      <Select
        id="token-permission"
        disabled={locked}
        aria-describedby="token-permission-hint"
        className={inputClass}
        value={permission}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="read">Read resource and logs</option>
        {(canOperate || !hasResource || permission === "operate") && (
          <option value="operate" disabled={!hasResource}>
            Read and operate resource
          </option>
        )}
      </Select>
    </Field>
  );
}

function IssuedToken({ token, original, onRevoke }: { token: string; original?: Token; onRevoke: (token: Token) => void }) {
  const online = useOnline();
  const issued = useRef<HTMLInputElement>(null);
  // The form that held focus is replaced by the one-time token, so move focus to it once.
  useEffect(() => {
    issued.current?.focus();
  }, [token]);
  return (
    <div className="min-w-0 space-y-3">
      <Notice title="Copy this token now">It will not be shown again. It grants access only to the selected resource.</Notice>
      <Field id="issued-token" label="New resource token">
        <input id="issued-token" ref={issued} className={inputClass} readOnly type="password" value={token} />
      </Field>
      <CopyButton text={token} label="Copy token" />
      {original && (
        <>
          <p>The original token is unchanged. Update and test your automation before revoking it.</p>
          <Button onClick={() => onRevoke(original)} disabled={!online}>
            Revoke original
          </Button>
        </>
      )}
    </div>
  );
}

function TokenResource({ workloads, value, locked, onChange }: { workloads: UseQueryResult<WorkloadSummary[]>; value: string; locked: boolean; onChange: (id: string) => void }) {
  return (
    <>
      <Field id="token-workload" label="Resource">
        <Select
          id="token-workload"
          disabled={locked}
          className={inputClass}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">Select resource</option>
          {workloads.data?.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </Select>
      </Field>
      {workloads.isError && (
        <Notice tone="error" title="Could not load resources">
          {errorMessage(workloads.error)}
        </Notice>
      )}
    </>
  );
}

function CreateToken({ original, onRevoke }: { original?: Token; onRevoke: (token: Token) => void }) {
  const workloads = useQuery(workloadsQuery);
  const client = useQueryClient();
  const online = useOnline();
  const [name, setName] = useState(original?.name ?? "");
  const [workload, setWorkload] = useState(original?.workload_id ?? "");
  const [permission, setPermission] = useState<string>(original?.permission ?? "read");
  const selected = workloads.data?.find((item) => item.id === workload);
  const canOperate = can(selected?.permissions, "operate");
  const insufficient = !selected || (permission === "operate" && !canOperate);
  const [days, setDays] = useState(30);
  const create = useMutation({
    gcTime: 0,
    mutationFn: () => request<{ token: string }>("POST", "/api/tokens", { name, workload_id: workload, permission, days }),
    onSuccess: () => client.invalidateQueries({ queryKey: tokenKey }),
  });
  if (create.data) return <IssuedToken token={create.data.token} original={original} onRevoke={onRevoke} />;
  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate();
      }}
    >
      {original && <Notice title="Create a replacement">The original will not be revoked automatically.</Notice>}
      <Field id="token-name" label="Name">
        <input id="token-name" className={inputClass} required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <TokenResource
        workloads={workloads}
        value={workload}
        locked={Boolean(original)}
        onChange={(id) => {
          setWorkload(id);
          setPermission("read");
        }}
      />
      <TokenPermission
        permission={permission}
        onChange={setPermission}
        locked={Boolean(original)}
        canOperate={canOperate}
        hasResource={Boolean(selected)}
      />
      <Field id="token-days" label="Expires in days">
        <input id="token-days" className={inputClass} type="number" required min={1} max={365} value={days} onChange={(event) => setDays(event.target.valueAsNumber)} />
      </Field>
      {original && workloads.isSuccess && insufficient && (
        <Notice tone="warn" title="Insufficient access">
          You cannot issue another token with this scope.
        </Notice>
      )}
      {create.isError && (
        <Notice tone="error" title="Could not create token">
          {errorMessage(create.error)}
        </Notice>
      )}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={!online || create.isPending || insufficient || workloads.isError}>
          Create token
        </Button>
      </div>
    </form>
  );
}

export function TokensPage() {
  const client = useQueryClient();
  const online = useOnline();
  const tokens = useQuery({ queryKey: tokenKey, queryFn: ({ signal }) => request<Token[]>("GET", "/api/tokens", undefined, signal) });
  const workloads = useQuery(workloadsQuery);
  const [creating, setCreating] = useState<Token | "new" | null>(null);
  const [view, setView] = useState("API keys");
  const [creatingKey, setCreatingKey] = useState(false);
  const [selected, setSelected] = useState<Token | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => request("DELETE", `/api/tokens/${encodeURIComponent(id)}`),
    onSuccess: () => client.invalidateQueries({ queryKey: tokenKey }),
  });
  return (
    <>
      <PageHeader
        actions={<>
          <Link to="/api-docs" className={buttonClass()}><BookOpen aria-hidden className="size-3.5" />API reference</Link>
          {view === "API keys" ? (
            <Button variant="primary" disabled={!online} onClick={() => setCreatingKey(true)}>Create API key</Button>
          ) : (
            <Button variant="primary" disabled={!online || revoke.isPending} onClick={() => { revoke.reset(); setCreating("new"); }}>Create resource token</Button>
          )}
        </>}
        tabs={<ViewSwitcher label="Token views" value={view} onChange={setView} options={["API keys", "Resource tokens", "By resource"].map(label => ({value: label, label}))} />}
        icon={<KeyRound aria-hidden />}
        title="API keys and tokens"
        description="API keys use the versioned API, CLI and MCP with chosen permissions. Resource tokens give automation access to one resource. Neither exceeds your own access."
      />
      {view === "API keys" && (
        <Section title="API keys" description="Personal and team credentials for /api/v1, the cove CLI and MCP clients." flush>
          <ApiKeyList />
        </Section>
      )}
      <Dialog drawer open={creatingKey} title="Create API key" onClose={() => setCreatingKey(false)}>
        <CreateApiKey />
      </Dialog>
      <Dialog drawer open={creating !== null} title={creating === "new" ? "Create resource token" : "Create replacement"} onClose={() => setCreating(null)}>
        {revoke.isError && (
          <Notice tone="error" title="Could not revoke token">
            {errorMessage(revoke.error)}
          </Notice>
        )}
        {creating && <CreateToken original={creating === "new" ? undefined : creating} onRevoke={setSelected} />}
      </Dialog>
      {view !== "API keys" && <Section title="Resource tokens" description="For existing automation that deploys or reads one resource through /api." flush>
        {tokens.isPending && <LoadingRows label="Loading tokens" />}
        {(tokens.isError || revoke.isError) && (
          <div className="space-y-2 p-3">
            {tokens.isError && (
              <Notice tone="error" title="Could not load tokens">
                {errorMessage(tokens.error)}
              </Notice>
            )}
            {revoke.isError && (
              <Notice tone="error" title="Could not revoke token">
                {errorMessage(revoke.error)}
              </Notice>
            )}
          </div>
        )}
        <ResourceTokens
          tokens={tokens.data}
          workloads={workloads.data}
          view={view}
          disabled={!online || revoke.isPending}
          onReplace={(token) => { revoke.reset(); setCreating(token); }}
          onRevoke={setSelected}
        />
      </Section>}

      <ConfirmDialog
        open={selected !== null}
        title="Revoke this resource token?"
        confirmLabel="Revoke token"
        danger
        onCancel={() => setSelected(null)}
        onConfirm={() => {
          if (selected) revoke.mutate(selected.id, { onSuccess: () => setCreating(current => current === selected ? null : current) });
          setSelected(null);
        }}
      >
        Automation using {selected?.name} will lose access immediately. Already accepted operations will continue.
      </ConfirmDialog>
    </>
  );
}

function TokenTables({ groups, names, expiryLabel, disabled, onReplace, onRevoke }: {
  groups: Map<string, Token[]>;
  names: Map<string, string>;
  expiryLabel: (token: Token) => string;
  disabled: boolean;
  onReplace: (token: Token) => void;
  onRevoke: (token: Token) => void;
}) {
  return [...groups].map(([id, group]) => (
    <table key={id} className="w-full table-fixed text-left">
      <caption className={id ? "border-y border-line bg-panel px-4 py-2 text-left text-sm font-medium break-all" : "sr-only"}>
        {id ? (names.get(id) ?? id) : "Resource tokens"}
      </caption>
      <thead>
        <tr className={tableHeadClass}>
          <th scope="col" className="pr-4 pl-4">
            Name
          </th>
          <th scope="col" className="hidden pr-4 sm:table-cell">
            Permission
          </th>
          <th scope="col" className="hidden pr-4 text-right md:table-cell">
            Expires
          </th>
          <th scope="col" className="pr-4 text-right">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {group.map((token) => (
          <tr key={token.id} className={tableRowClass}>
            <td className="py-2 pr-4 pl-4">
              <p className="text-[13px] font-medium break-words text-fg">{token.name}</p>
              {expiryLabel(token) && <p className="text-xs text-warn">{expiryLabel(token)}</p>}
              <p className="text-xs break-words text-fg-muted">
                {names.get(token.workload_id) ?? token.workload_id}
                <span className="sm:hidden"> · {permissionLabels[token.permission]}</span>
                <span className="md:hidden"> · Expires <AbsoluteTime value={token.expires_at} /></span>
              </p>
            </td>
            <td className="hidden py-2 pr-4 text-[13px] text-fg-muted sm:table-cell">{permissionLabels[token.permission]}</td>
            <td className="hidden py-2 pr-4 text-right text-[13px] break-words text-fg-muted tabular-nums md:table-cell"><AbsoluteTime value={token.expires_at} /></td>
            <td className="py-2 pr-4 text-right">
              <div className="flex flex-wrap justify-end gap-1">
                <Button size="sm" aria-label={`Replace ${token.name}`} disabled={disabled} onClick={() => onReplace(token)}>
                  Replace
                </Button>
                <Button size="sm" variant="danger" aria-label={`Revoke ${token.name}`} disabled={disabled} onClick={() => onRevoke(token)}>
                  Revoke
                </Button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  ));
}

function ResourceTokens({ tokens, workloads, view, disabled, onReplace, onRevoke }: {
  tokens: Token[] | undefined;
  workloads: WorkloadSummary[] | undefined;
  view: string;
  disabled: boolean;
  onReplace: (token: Token) => void;
  onRevoke: (token: Token) => void;
}) {
  const [search, setSearch] = useState("");
  const [resource, setResource] = useState("");
  const [expiry, setExpiry] = useState("");
  const now = useNow(60_000);
  const names = new Map(workloads?.map((item) => [item.id, item.name]));
  const resources = new Set(tokens?.map((token) => token.workload_id));
  function expiryLabel(token: Token) {
    const remaining = Date.parse(token.expires_at) - now;
    if (remaining <= 0) return "Expired";
    return remaining <= 7 * 86400000 ? "Expiring soon" : "";
  }
  const filtered = (tokens ?? []).filter(
    (token) =>
      (!resource || resource === token.workload_id) &&
      (!expiry || expiryLabel(token) === expiry) &&
      [token.name, names.get(token.workload_id) ?? token.workload_id].some((value) => value.toLowerCase().includes(search.trim().toLowerCase())),
  );
  const groups = new Map<string, Token[]>();
  for (const token of filtered) {
    const key = view === "Resource tokens" ? "" : token.workload_id;
    const group = groups.get(key);
    if (group) group.push(token);
    else groups.set(key, [token]);
  }
  function reset() {
    setSearch("");
    setResource("");
    setExpiry("");
  }
  return (
    <>
      {tokens?.length === 0 && <p className="px-4 py-3 text-[13px] text-fg-muted">No resource tokens created.</p>}
      {tokens && tokens.length > 0 && (
        <>
          <FilterToolbar
            label="Filter tokens"
            search={search}
            onSearch={setSearch}
            searchPlaceholder="Search by token name or resource"
            active={Boolean(search || expiry || resource)}
            onReset={reset}
            summary={`${filtered.length} tokens`}
          >
            <FilterSelect id="token-filter-resource" label="Filter resource" value={resource} onChange={setResource}>
              <option value="">All resources</option>
              {[...resources].map((id) => (
                <option key={id} value={id}>
                  {names.get(id) ?? id}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect id="token-filter-expiry" label="Expiry" value={expiry} onChange={setExpiry}>
              <option value="">All expiries</option>
              <option value="Expiring soon">Expires within 7 days</option>
              <option value="Expired">Expired</option>
            </FilterSelect>
          </FilterToolbar>
          {!filtered.length && <NoMatches what="tokens" scope="No tokens match these filters." onReset={reset} />}
        </>
      )}
      <TokenTables
        groups={groups}
        names={names}
        expiryLabel={expiryLabel}
        disabled={disabled}
        onReplace={onReplace}
        onRevoke={onRevoke}
      />
    </>
  );
}
