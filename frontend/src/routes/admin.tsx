import { mcpSettingsQuery } from "../api/mcp";
import { metricsTokenQuery } from "../api/outputs";
import { panelRecoveryQuery } from "../api/panel-recovery";
import { transferLimitsQuery } from "../api/backup-transfers";
import { fileTransferLimitsQuery } from "../api/files";
import { retentionQuery, storageUsageQuery, operationRetentionQuery } from "../api/telemetry";
import { formatBytes } from "../lib/format";
import { BackupTransferLimit } from "../components/BackupTransferLimit";
import { FileTransferLimit } from "../components/FileTransferLimit";
import { McpSettings } from "../components/McpSettings";
import { MetricsExport } from "../components/MetricsExport";
import { PanelRecovery } from "../components/PanelRecovery";
import { OperationRetentionPasses, StorageUsage, TelemetryRetention } from "../components/TelemetryRetention";
import { auditExportQuery, oidcProvidersQuery, outboundProxyQuery, panelAccessQuery, securityPostureQuery } from "../api/instance-settings";
import { templateRepositoriesQuery } from "../api/templates";
import { secondFactorPolicyQuery } from "../api/security";
import { githubTeamSourcesQuery, ldapProvidersQuery, scimSettingsQuery } from "../api/directory";
import { InstanceIntegrations } from "../components/InstanceIntegrations";
import { AuditExport, InstanceSecondFactor, SignInProviders } from "../components/InstanceSecurity";
import { PanelAccessSettings } from "../components/PanelAccess";
import { OutboundProxy } from "../components/OutboundProxy";
import { TemplateRepositories } from "../components/TemplateRepositories";
import { SecurityPosture } from "../components/SecurityPosture";
import { LoginHistory, loginHistoryDescription } from "../components/LoginHistory";
import { GitHubTeamSync } from "../components/GitHubTeamSync";
import { LdapProviders } from "../components/LdapProviders";
import { ScimProvisioning } from "../components/ScimProvisioning";
import { scimLinksQuery, type ScimLink } from "../api/directory";
import { useResetSecondFactor } from "../api/security";
import { Settings, ShieldCheck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage } from "../api/client";
import { settingsQuery, usersQuery, useResetLink, useUpdateSettings, useUpdateUser, type InstanceSettings, type User } from "../api/teams";
import { updatesQuery, useUpdateChannel, type UpdateChannelName, type UpdateTarget } from "../api/updates";
import type { Tone } from "../lib/nodes";
import { Select } from "../components/Select";
import { FilterToolbar, FilterSelect, NoMatches } from "../components/FilterToolbar";
import { ConfirmDialog, Dialog } from "../components/ConfirmDialog";
import { CopyButton } from "../components/CopyButton";
import { RelativeTime } from "../components/RelativeTime";
import { StatusLabel } from "../components/status";
import { Button, EmptyState, Field, LoadingRows, Notice, PageHeader, QueryError, Section, SettingRow, SettingRows } from "../components/ui";
import { useOnline } from "../lib/hooks";
import { useSession } from "../lib/session";
import { inputClass } from "../lib/styles";

function Configured({ enabled }: { enabled: boolean }) {
  return <StatusLabel tone={enabled ? "ok" : "neutral"} label={enabled ? "Configured" : "Not configured"} />;
}

const channelLabels: Record<UpdateChannelName, string> = {
  release: "Release — published stable versions",
  beta: "Beta — every successful main build",
};

function shortRevision(revision: string) {
  return revision ? revision.slice(0, 12) : "unknown";
}

function targetStatus(target: UpdateTarget | undefined, current: boolean): { tone: Tone; label: string } {
  if (current) return { tone: "ok", label: "Selected" };
  if (!target?.available) return { tone: "neutral", label: "Not observed" };
  if (!target.allowed) return { tone: "bad", label: "Blocked" };
  if (target.downgrade) return { tone: "warn", label: "Downgrade" };
  return { tone: "ok", label: "Available" };
}

// A channel can be chosen when it is already selected (an idempotent save) or when the host updater's latest
// observation of it is fresh and comparable with this build. Blocked targets are never sent to the API.
function selectable(target: UpdateTarget | undefined, current: boolean) {
  return current || Boolean(target?.available && target.allowed);
}

function ChannelTarget({ name, target, current }: { name: UpdateChannelName; target: UpdateTarget | undefined; current: boolean }) {
  const status = targetStatus(target, current);
  return (
    <li className="space-y-1 py-2.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-[13px] font-medium text-fg">{name === "release" ? "Release" : "Beta"}</p>
        <StatusLabel tone={status.tone} label={status.label} />
      </div>
      {target?.version ? (
        <p className="text-xs text-fg-muted">
          <span className="font-mono break-all text-fg">{target.version}</span>
          <span> · revision </span>
          <span className="font-mono break-all" title={target.revision}>{shortRevision(target.revision)}</span>
          {target.checked_at && <> · checked <RelativeTime value={target.checked_at} /></>}
        </p>
      ) : (
        <p className="text-xs text-fg-muted">The host updater has not reported this channel.</p>
      )}
      {target?.message && <p className="text-xs break-words text-fg-muted">{target.message}</p>}
    </li>
  );
}

function UpdateChannel() {
  const settings = useQuery(updatesQuery);
  const update = useUpdateChannel();
  const online = useOnline();
  const [downgrade, setDowngrade] = useState<UpdateChannelName | null>(null);
  if (settings.isPending) return <LoadingRows label="Loading update settings" rows={2} />;
  if (settings.isError) return <QueryError what="update settings" error={settings.error} onRetry={() => void settings.refetch()} retrying={settings.isFetching} />;
  const data = settings.data;
  const targets = data.targets ?? {};
  const pendingTarget = downgrade ? targets[downgrade] : undefined;

  function choose(channel: UpdateChannelName) {
    if (channel === data.channel) {
      update.mutate({ channel });
      return;
    }
    const target = targets[channel];
    if (!target || !selectable(target, false)) return;
    if (target.downgrade) {
      update.reset();
      setDowngrade(channel);
      return;
    }
    update.mutate({ channel, target_revision: target.revision });
  }

  return <div className="space-y-4">
    <SettingRows>
      <SettingRow label="Installed version" description={<>Build channel: {data.build_channel} · revision <span className="font-mono" title={data.revision}>{shortRevision(data.revision)}</span></>}>
        <span className="font-mono text-xs break-all">{data.version}</span>
      </SettingRow>
      <Field id="update-channel" label="Update channel" layout="row" hint="The host updater checks both channels hourly and reports what each would install; the browser never contacts the release registry. Workers follow the panel. A channel whose database schema is incompatible with this build is blocked and cannot be confirmed. The host updater must be installed first.">
        <Select id="update-channel" value={data.channel} aria-describedby="update-channel-hint" disabled={!online || update.isPending} onChange={(event) => {
          const channel = event.target.value;
          if (channel === "beta" || channel === "release") choose(channel);
        }}>
          {(["release", "beta"] as const).map((channel) => (
            <option key={channel} value={channel} disabled={!selectable(targets[channel], channel === data.channel)}>{channelLabels[channel]}</option>
          ))}
        </Select>
      </Field>
      <SettingRow label="Channel targets" description="What each channel would install, from the host updater's latest observation. Observations older than two hours cannot be used.">
        <ul aria-label="Channel targets" className="w-full divide-y divide-line">
          {(["release", "beta"] as const).map((channel) => <ChannelTarget key={channel} name={channel} target={targets[channel]} current={channel === data.channel} />)}
        </ul>
      </SettingRow>
    </SettingRows>
    {data.confirmed_downgrade_version && (
      <Notice tone="warn" title="Downgrade confirmed">
        The host updater may install <span className="font-mono">{data.confirmed_downgrade_version}</span> (revision <span className="font-mono break-all">{shortRevision(data.confirmed_downgrade_revision ?? "")}</span>).
      </Notice>
    )}
    {update.isError && <Notice tone="error" title="Could not change update channel">{errorMessage(update.error)}</Notice>}
    {update.isSuccess && <Notice tone="success" title="Update channel saved">The next host update check will use this channel.</Notice>}
    <ConfirmDialog
      open={downgrade !== null && pendingTarget !== undefined}
      title="Downgrade the panel?"
      confirmLabel={`Switch to ${downgrade === "beta" ? "beta" : "release"}`}
      danger
      pending={update.isPending}
      onCancel={() => setDowngrade(null)}
      onConfirm={() => {
        if (!downgrade || !pendingTarget) return;
        update.mutate({ channel: downgrade, confirm_downgrade: true, target_revision: pendingTarget.revision }, { onSettled: () => setDowngrade(null) });
      }}
    >
      <p>
        The installed version is <span className="font-mono text-fg">{data.version}</span>. The {downgrade} channel would install the older <span className="font-mono text-fg">{pendingTarget?.version}</span> (revision <span className="font-mono break-all text-fg">{shortRevision(pendingTarget?.revision ?? "")}</span>).
      </p>
      <p className="mt-2">This confirmation applies only to that revision. If the channel reports a different revision, you will be asked again. Its database schema matches this build, but application data changed since then is not reversed. Take a backup first.</p>
    </ConfirmDialog>
  </div>;
}

function SignInSettings() {
  const settings = useQuery(settingsQuery);
  const update = useUpdateSettings();
  const online = useOnline();
  if (settings.isPending) return <p className="text-[13px] text-fg-muted">Loading settings</p>;
  if (settings.isError) return <QueryError what="settings" error={settings.error} onRetry={() => void settings.refetch()} retrying={settings.isFetching} />;
  const { registration_enabled: open, email_enabled: email, github_enabled: github } = settings.data;
  return (
    <div className="space-y-4">
      <SettingRows>
        <SettingRow label="Email delivery" description="Verification, invitations and password resets. Configure below.">
          <Configured enabled={email} />
        </SettingRow>
        <SettingRow label="GitHub sign-in" description="Configure below.">
          <Configured enabled={github} />
        </SettingRow>
        <SettingRow
          label={`Open registration ${open ? "is on" : "is off"}`}
          description={
            <>
              {open
                ? "Anyone who can reach this dashboard can create an account. New accounts have no team access until invited or they create a team."
                : "Only invited people can create accounts. Invitation links still work."}
              {!open && !email && " Registration needs email delivery so new addresses can be verified."}
            </>
          }
        >
          <Button disabled={!online || (!open && !email)} pending={update.isPending} onClick={() => update.mutate({ registration_enabled: !open })}>
            {open ? "Close registration" : "Open registration"}
          </Button>
        </SettingRow>
      </SettingRows>
      {update.isError && <Notice tone="error" title="Could not change registration">{errorMessage(update.error)}</Notice>}
    </div>
  );
}

function ResetLink({ user, onClose }: { user: User; onClose: () => void }) {
  const reset = useResetLink();
  return (
    <div className="space-y-3 border-t border-line bg-panel p-4">
      {reset.data ? (
        <>
          <Field id={`reset-${user.id}`} label={`Password reset link for ${user.email}`} hint={<>Expires <RelativeTime value={reset.data.expires_at} />. Share it privately; it is not shown again.</>}>
            <input id={`reset-${user.id}`} className={`${inputClass} font-mono`} readOnly value={reset.data.url} aria-describedby={`reset-${user.id}-hint`} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={reset.data.url} label="Copy link" />
            <Button onClick={onClose}>Done</Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-[13px] text-fg-muted">Creates a one-time link that lets {user.email} choose a new password. Use it when email delivery is unavailable.</p>
          {reset.isError && <Notice tone="error" title="Could not create a reset link">{errorMessage(reset.error)}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" pending={reset.isPending} onClick={() => reset.mutate(user.id)}>
              Create reset link
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

type UserChange = { user: User; action: "disable" | "enable" | "role" };

function UserChangeDialog({ change, update, onClose }: {
  change: UserChange;
  update: ReturnType<typeof useUpdateUser>;
  onClose: () => void;
}) {
  const confirmAction =
    change.action === "role"
      ? change.user.is_admin
        ? "Remove administrator"
        : "Make administrator"
      : change.action === "enable"
        ? "Enable user"
        : "Disable user";
  return (
    <ConfirmDialog
      open
      title={
        change.action === "role"
          ? `Change administrator access for ${change.user.email}?`
          : `${change.action === "enable" ? "Enable" : "Disable"} ${change.user.email}?`
      }
      confirmLabel={confirmAction}
      danger={change.action !== "enable"}
      onCancel={onClose}
      onConfirm={() => {
        const { user, action } = change;
        update.mutate({
          id: user.id,
          disabled: action === "role" ? user.disabled : action === "disable",
          is_admin: action === "role" ? !user.is_admin : user.is_admin,
        });
        onClose();
      }}
    >
      {change.action === "role" && (
        <p>
          {change.user.is_admin ? "This removes administrator access across all teams." : "This grants administrator access across all teams."} All sessions
          for this account will be signed out.
        </p>
      )}
      {change.action === "disable" && (
        <p>They are signed out and cannot sign in until enabled again. Their team memberships are kept. Cove refuses to disable the last administrator.</p>
      )}
      {change.action === "enable" && <p>This allows the account to sign in again. Check the identity provider's status before restoring access.</p>}
    </ConfirmDialog>
  );
}

function UserSignInHistory({ user, onBack }: { user: User; onBack: () => void }) {
  return (
    <>
      <div className="space-y-2 border-b border-line px-4 py-3">
        <Button size="sm" onClick={onBack}>
          Back to {user.name || user.email}
        </Button>
        <h2 className="text-sm font-semibold">Sign-in history</h2>
        <p className="break-all text-[13px]">{user.email}</p>
        <p className="text-xs text-fg-muted">{loginHistoryDescription}</p>
      </div>
      <LoginHistory userId={user.id} />
    </>
  );
}

function Users() {
  const session = useSession();
  const users = useQuery(usersQuery);
  // Optional context: the list still works when provisioning links cannot be read.
  const links = useQuery(scimLinksQuery);
  const provisioned = new Map<string, ScimLink>((links.data ?? []).map((link) => [link.user_id, link]));
  const update = useUpdateUser();
  const online = useOnline();
  const resetFactor = useResetSecondFactor();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [source, setSource] = useState("");
  const [selected, setSelected] = useState("");
  const [resetting, setResetting] = useState<string | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [change, setChange] = useState<UserChange | null>(null);
  const [clearing, setClearing] = useState<User | null>(null);
  if (users.isPending) return <LoadingRows label="Loading users" rows={2} />;
  if (users.isError) {
    return (
      <div className="p-3">
        <QueryError what="users" error={users.error} onRetry={() => void users.refetch()} retrying={users.isFetching} />
      </div>
    );
  }
  const inspecting = users.data.find((user) => user.id === history);
  if (inspecting) return <UserSignInHistory user={inspecting} onBack={() => setHistory(null)} />;
  const filtered = users.data.filter((user) => {
    if (role === "admin" && !user.is_admin) return false;
    if (role === "user" && user.is_admin) return false;
    if (role === "disabled" && !user.disabled) return false;
    if (source && provisioned.has(user.id) !== (source === "scim")) return false;
    return [user.email, user.name].some((value) => value?.toLowerCase().includes(search.trim().toLowerCase()));
  });
  function resetFilters() {
    setSearch("");
    setRole("");
    setSource("");
  }
  return (
    <>
      <FilterToolbar
        label="Filter accounts"
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search by name or email"
        active={Boolean(search || role || source)}
        onReset={resetFilters}
        summary={`${filtered.length} accounts`}
      >
        <FilterSelect id="user-role" label="Role and status" value={role} onChange={setRole}>
          <option value="">All roles</option>
          <option value="admin">Administrators</option>
          <option value="user">Users</option>
          <option value="disabled">Disabled</option>
        </FilterSelect>
        {links.isSuccess && (
          <FilterSelect id="user-source" label="Source" value={source} onChange={setSource}>
            <option value="">All sources</option>
            <option value="scim">SCIM</option>
            <option value="other">Other accounts</option>
          </FilterSelect>
        )}
      </FilterToolbar>
      {filtered.length === 0 && <NoMatches what="accounts" scope="No accounts match these filters." onReset={resetFilters} />}
      {update.isError && (
        <div className="p-3">
          <Notice tone="error" title="Could not update the user">
            {errorMessage(update.error)}
          </Notice>
        </div>
      )}
      {resetFactor.isError && (
        <div className="p-3">
          <Notice tone="error" title="Could not reset the second factor">
            {errorMessage(resetFactor.error)}
          </Notice>
        </div>
      )}
      {resetFactor.isSuccess && (
        <div className="p-3">
          <Notice tone="success" title="Second factor reset">
            Their authenticator app, passkeys and recovery codes were removed and their sessions signed out. If a second factor is required, they enrol again
            after signing in.
          </Notice>
        </div>
      )}
      <ul className="divide-y divide-line">
        {filtered.map((user) => {
          const self = user.id === session?.user_id;
          const link = provisioned.get(user.id);
          const deprovisioned = link !== undefined && (!link.active || link.deleted_at !== null);
          const busy = !online || (update.isPending && update.variables.id === user.id);
          return (
            <li key={user.id}>
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium break-words text-fg">
                    {user.name || user.email}
                    {self && <span className="ml-2 text-xs font-normal text-fg-subtle">You</span>}
                  </p>
                  <p className="text-xs break-all text-fg-muted">
                    {user.email} · {user.is_admin ? "Instance administrator" : "User"}
                    {link && " · Provisioned by SCIM"}
                    {user.disabled && <span className="text-warn"> · Disabled</span>}
                  </p>
                  {deprovisioned && (
                    <p className="text-xs text-warn">
                      {link.deleted_at ? "Deleted" : "Deactivated"} by the identity provider: signed out everywhere and API tokens revoked.
                    </p>
                  )}
                </div>
                <Button size="sm" aria-label={`Manage ${user.email}`} onClick={() => setSelected(user.id)}>
                  Manage
                </Button>
              </div>
              {selected === user.id && (
                <Dialog
                  drawer
                  open
                  title={user.name || "User account"}
                  onClose={() => {
                    setSelected("");
                    setResetting(null);
                    setHistory(null);
                  }}
                >
                  <div className="space-y-3 break-words">
                    <p className="break-all">{user.email}</p>
                    {deprovisioned && (
                      <Notice tone="warn" title={`${link.deleted_at ? "Deleted" : "Deactivated"} by the identity provider`}>
                        SCIM signed the user out everywhere and revoked API tokens. The account stays listed for history.
                      </Notice>
                    )}
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 border-y border-line py-3">
                      <dt>Role</dt>
                      <dd className="text-right text-fg">{user.is_admin ? "Instance administrator" : "User"}</dd>
                      <dt>Status</dt>
                      <dd className="text-right text-fg">{user.disabled ? "Disabled" : "Active"}</dd>
                      <dt>Source</dt>
                      <dd className="text-right text-fg">
                        {link
                          ? `SCIM / ${link.deleted_at ? "Deleted" : link.active ? "Active" : "Deactivated"}`
                          : links.isSuccess
                            ? "Cove account"
                            : "Unavailable"}
                      </dd>
                    </dl>
                    <div>
                      <h3 className="font-medium text-fg">Recent sign-ins</h3>
                      <LoginHistory userId={user.id} recent />
                      <Button size="sm" onClick={() => setHistory(user.id)} disabled={resetting !== null}>
                        Show all sign-in history
                      </Button>
                    </div>
                    <h3 className="font-medium text-fg">Account actions</h3>
                    <p className="text-xs">Changing a user's role or status signs them out of every session.</p>
                    {update.isError && update.variables.id === user.id && (
                      <Notice tone="error" title="Could not update the user">
                        {errorMessage(update.error)}
                      </Notice>
                    )}
                    {resetFactor.isError && resetFactor.variables === user.id && (
                      <Notice tone="error" title="Could not reset the second factor">
                        {errorMessage(resetFactor.error)}
                      </Notice>
                    )}
                    {resetFactor.isSuccess && resetFactor.variables === user.id && (
                      <Notice tone="success" title="Second factor reset">
                        Their authenticator app, passkeys and recovery codes were removed. They have been signed out of every session.
                      </Notice>
                    )}
                    <div className="flex flex-wrap gap-2 border-y border-line py-3">
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => setChange({ user, action: "role" })}>
                        {user.is_admin ? "Remove administrator" : "Make administrator"}
                        <span className="sr-only"> {user.email}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`${user.disabled ? "Enable" : "Disable"} ${user.email}`}
                        disabled={busy || self}
                        onClick={() => setChange({ user, action: user.disabled ? "enable" : "disable" })}
                      >
                        {user.disabled ? "Enable" : "Disable"}
                      </Button>
                      <Button variant="ghost" size="sm" disabled={!online || user.disabled} onClick={() => setResetting(user.id)}>
                        Reset link<span className="sr-only"> for {user.email}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!online}
                        pending={resetFactor.isPending && resetFactor.variables === user.id}
                        onClick={() => setClearing(user)}
                      >
                        Reset second factor<span className="sr-only"> for {user.email}</span>
                      </Button>
                    </div>
                    {resetting === user.id && <ResetLink user={user} onClose={() => setResetting(null)} />}
                  </div>
                </Dialog>
              )}
            </li>
          );
        })}
      </ul>
      {change && <UserChangeDialog change={change} update={update} onClose={() => setChange(null)} />}
      <ConfirmDialog
        open={clearing !== null}
        title={`Reset the second factor for ${clearing?.email ?? "this user"}?`}
        confirmLabel="Reset second factor"
        danger
        onCancel={() => setClearing(null)}
        onConfirm={() => {
          if (clearing) resetFactor.mutate(clearing.id);
          setClearing(null);
        }}
      >
        <p className="font-medium text-fg">Confirm their identity another way first.</p>
        <ul className="my-3 list-disc space-y-1 pl-5">
          <li>Remove the authenticator app and every passkey.</li>
          <li>Invalidate all recovery codes.</li>
          <li>Sign out all sessions.</li>
        </ul>
        If the instance or one of their teams requires a second factor, they must enrol again before using projects and resources.
        {clearing?.id === session?.user_id && " This is your own account: you will be signed out."}
      </ConfirmDialog>
    </>
  );
}

interface SettingRow {
  id: string;
  name: string;
  group: string;
  value: string | undefined;
  review?: boolean;
  missing?: boolean;
  editor?: React.ReactNode;
}

function useSecurityRows(review: ReadonlySet<string>): SettingRow[] {
  const factors = useQuery(secondFactorPolicyQuery(null)).data;
  const access = useQuery(panelAccessQuery).data;
  const audit = useQuery(auditExportQuery).data?.configuration;
  const destinations = [audit?.webhook_url && "Webhook", audit?.syslog_address && "Syslog"].filter(Boolean);
  return [
    {
      id: "two-step-verification",
      name: "Two-step verification",
      group: "Security",
      value: factors && (factors.require_second_factor ? "Required for every account" : "Optional unless a team requires it"),
      review: review.has("admin_second_factor_required") || review.has("admin_second_factor_enrolled"),
      editor: <InstanceSecondFactor />,
    },
    {
      id: "panel-access",
      name: "Panel access",
      group: "Security",
      value: access?.allowlist && `${access.allowlist.length} allowed ranges`,
      review: review.has("panel_allowlist"),
    },
    {
      id: "audit-export",
      name: "Audit export",
      group: "Security",
      value: audit && (destinations.join(" and ") || "No webhook or syslog destination"),
      review: review.has("audit_export_retention"),
      missing: !destinations.length,
      editor: <AuditExport />,
    },
  ];
}

function useIdentityRows(settings: InstanceSettings | undefined, review: ReadonlySet<string>): SettingRow[] {
  const providers = useQuery(oidcProvidersQuery).data;
  const ldap = useQuery(ldapProvidersQuery).data;
  const github = useQuery(githubTeamSourcesQuery).data;
  const scim = useQuery(scimSettingsQuery).data;
  return [
    {
      id: "sign-in",
      name: "Sign-in",
      group: "Sign-in",
      value: settings && (settings.registration_enabled ? "Open registration" : "Invitation only"),
      review: review.has("registration"),
    },
    {
      id: "providers",
      name: "Identity providers",
      group: "Sign-in",
      value: providers && `${providers.length} configured`,
      missing: !providers?.length,
      review: review.has("password_login"),
    },
    { id: "ldap", name: "LDAP directories", group: "Sign-in", value: ldap && `${ldap.providers?.length ?? 0} directories`, missing: !ldap?.providers?.length },
    { id: "github-team-sync", name: "GitHub team sync", group: "Directories", value: github && `${github.length} sources`, missing: !github?.length },
    {
      id: "provisioning",
      name: "SCIM provisioning",
      group: "Directories",
      value: scim && (scim.enabled ? "Accepting requests" : "Off"),
      missing: !scim?.token_configured,
    },
  ];
}

function useConnectionRows(settings: InstanceSettings | undefined): SettingRow[] {
  const proxy = useQuery(outboundProxyQuery).data;
  const templates = useQuery(templateRepositoriesQuery({ kind: "instance" })).data;
  const mcp = useQuery(mcpSettingsQuery).data;
  const metrics = useQuery(metricsTokenQuery).data;
  const integrations = [settings?.email_enabled && "Email", settings?.github_enabled && "GitHub"].filter(Boolean);
  return [
    {
      id: "instance-integrations",
      name: "Instance integrations",
      group: "Connections",
      value: settings && (integrations.join(" and ") || "No enabled integrations"),
      missing: !integrations.length,
    },
    {
      id: "outbound-proxy",
      name: "Outbound proxy",
      group: "Connections",
      value: proxy && (proxy.http_proxy || proxy.https_proxy ? "Proxy enabled" : "Direct connections"),
      missing: !proxy?.http_proxy && !proxy?.https_proxy,
    },
    {
      id: "template-sources",
      name: "Template sources",
      group: "Resources",
      value: templates && `${templates.repositories.length} sources`,
      missing: !templates?.repositories.length,
    },
    { id: "mcp-server", name: "MCP server", group: "Connections", value: mcp && (mcp.enabled ? "Enabled" : "Off") },
    { id: "metrics-export", name: "Metrics export", group: "Connections", value: metrics && (metrics.configured ? "Token configured" : "No token"), missing: !metrics?.configured },
  ];
}

function useMaintenanceRows(): SettingRow[] {
  const updates = useQuery(updatesQuery).data;
  const recovery = useQuery(panelRecoveryQuery).data;
  const transfers = useQuery(transferLimitsQuery).data;
  const files = useQuery(fileTransferLimitsQuery).data;
  const retention = useQuery(retentionQuery).data;
  const storage = useQuery(storageUsageQuery).data;
  const passes = useQuery(operationRetentionQuery).data;
  return [
    { id: "panel-recovery", name: "Panel recovery", group: "Maintenance", value: recovery && (recovery.config.enabled ? "Scheduled backups" : "No schedule") },
    { id: "backup-transfer", name: "Backup transfer limit", group: "Maintenance", value: transfers && formatBytes(transfers.backup_bytes) },
    { id: "file-transfer", name: "File transfer limit", group: "Maintenance", value: files && formatBytes(files.file_bytes) },
    { id: "telemetry-retention", name: "Telemetry retention", group: "Maintenance", value: retention && `Logs for ${retention.log_days} days` },
    { id: "stored-data", name: "Stored data", group: "Maintenance", value: storage && `${formatBytes(storage.logs.bytes)} of logs` },
    { id: "operation-retention", name: "Operation retention", group: "Maintenance", value: passes && `${passes.length} statuses` },
    { id: "updates", name: "Updates", group: "Maintenance", value: updates && `${updates.version} / ${updates.channel}` },
  ];
}

function InstanceDirectory() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [editor, setEditor] = useState("");
  const posture = useQuery(securityPostureQuery);
  const settings = useQuery(settingsQuery).data;
  const review = new Set(posture.data?.checks?.filter((check) => check.status !== "pass").map((check) => check.id));
  const rows = [
    ...useSecurityRows(review),
    ...useIdentityRows(settings, review),
    ...useConnectionRows(settings),
    ...useMaintenanceRows(),
  ];
  const filtered = rows.filter((row) => {
    if (status === "review" && !row.review) return false;
    if (status === "missing" && (!row.value || !row.missing)) return false;
    return [row.name, row.group, row.value].some((value) => value?.toLowerCase().includes(search.trim().toLowerCase()));
  });
  const selected = rows.find((row) => row.id === editor);
  const related =
    posture.data?.checks?.filter((check) =>
      editor === "two-step-verification"
        ? check.id === "admin_second_factor_required" || check.id === "admin_second_factor_enrolled"
        : editor === "audit-export" && check.id === "audit_export_retention",
    ) ?? [];
  function reset() {
    setSearch("");
    setStatus("");
  }
  return (
    <>
      <SecurityPosture onOpen={setEditor} />
      <Section title="Instance settings" flush>
        <FilterToolbar
          label="Filter settings"
          search={search}
          onSearch={setSearch}
          searchPlaceholder="Search settings"
          active={Boolean(search || status)}
          onReset={reset}
          summary={`${filtered.length} of ${rows.length} areas`}
        >
          <FilterSelect id="area-status" label="Settings status" value={status} onChange={setStatus}>
            <option value="">All settings</option>
            <option value="review">Needs review</option>
            <option value="missing">Not configured</option>
          </FilterSelect>
        </FilterToolbar>
        {!filtered.length && <NoMatches what="settings" scope="No areas match these filters." onReset={reset} />}
        <ul className="divide-y divide-line">
          {filtered.map((row) => {
            const detail = (
              <>
                <span className="font-medium">{row.name}</span>
                <span className="hidden text-xs text-fg-muted md:block">{row.group}</span>
                <span className="break-words text-xs text-fg-muted">{row.value ?? "Unavailable"}</span>
                {row.review ? (
                  <StatusLabel tone="warn" label="Review" />
                ) : row.value ? (
                  <StatusLabel tone="neutral" label={row.missing ? "Not configured" : "Configured"} />
                ) : null}
              </>
            );
            const style = "grid w-full gap-1 px-4 py-3 text-left text-[13px] hover:bg-raised md:grid-cols-[1.5fr_1fr_2fr_1fr] md:gap-3";
            return (
              <li key={row.id}>
                {row.editor ? (
                  <button className={style} onClick={() => setEditor(row.id)}>
                    {detail}
                  </button>
                ) : (
                  <a href={`#${row.id}`} className={style}>
                    {detail}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
        <Dialog
          drawer
          open={Boolean(selected)}
          title={selected?.name ?? "Settings"}
          onClose={() => {
            if (editor) void posture.refetch();
            setEditor("");
          }}
        >
          {selected?.editor}
          {selected && related.length > 0 && (
            <div className="mt-5 border-t border-line pt-4">
              <h3 className="font-medium text-fg">Related checks</h3>
              <ul className="divide-y divide-line">
                {related.map((check) => (
                  <li key={check.id} className="space-y-1 py-2">
                    <StatusLabel tone={check.status === "pass" ? "ok" : "warn"} label={check.status === "pass" ? "Passed" : "Review"} />
                    <p>{check.message}</p>
                    {check.status !== "pass" && <p>{check.remediation}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Dialog>
      </Section>
    </>
  );
}

export function AdminPage() {
  const session = useSession();
  if (!session?.is_admin) {
    return (
      <>
        <PageHeader icon={<Settings aria-hidden />} title="Settings" />
        <EmptyState title="Instance administrators only">Ask an instance administrator to change sign-in settings or user accounts.</EmptyState>
      </>
    );
  }
  return (
    <>
      <PageHeader
        icon={<Settings aria-hidden />}
        title="Settings"
        description="Manage sign-in, provisioning, security, MCP, network, transfers, recovery and data retention for this Cove instance."
      />
      <InstanceDirectory />
      <div id="sign-in">
        <Section title="Sign-in" width="form">
          <SignInSettings />
        </Section>
      </div>
      <div id="providers"><SignInProviders /></div>
      <div id="ldap"><LdapProviders /></div>

      <div id="panel-access">
        <PanelAccessSettings />
      </div>
      <div id="instance-integrations"><InstanceIntegrations /></div>
      <div id="mcp-server">
        <Section title="MCP server" width="form" description="Let MCP clients use the public API with scoped API keys. Off by default.">
          <McpSettings />
        </Section>
      </div>
      <GitHubTeamSync />
      <div id="provisioning">
        <ScimProvisioning />
      </div>
      <div id="outbound-proxy"><OutboundProxy /></div>
      <div id="template-sources"><TemplateRepositories scope={{ kind: "instance" }} /></div>

      <div id="updates">
        <Section title="Updates" width="form">
          <UpdateChannel />
        </Section>
      </div>
      <div id="panel-recovery"><PanelRecovery /></div>
      <div id="backup-transfer"><BackupTransferLimit /></div>
      <div id="file-transfer"><FileTransferLimit /></div>
      <div id="telemetry-retention"><TelemetryRetention /></div>
      <div id="metrics-export"><MetricsExport /></div>
      <div id="stored-data"><StorageUsage /></div>
      <div id="operation-retention"><OperationRetentionPasses /></div>
    </>
  );
}

export function UsersPage() {
  const session = useSession();
  return (
    <>
      <PageHeader icon={<ShieldCheck aria-hidden />} title="Users" description="Manage accounts and instance administrators across all teams." />
      {session?.is_admin ? (
        <Section title="User accounts" flush>
          <Users />
        </Section>
      ) : (
        <EmptyState title="Instance administrators only">Ask an instance administrator to manage user accounts.</EmptyState>
      )}
    </>
  );
}
