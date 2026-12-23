import { ResourceDefaultsSection } from "../components/ResourceDefaults";
import { TeamTimezone } from "../components/TimezoneSettings";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { Users } from "lucide-react";
import { FilterSelect, FilterToolbar, NoMatches } from "../components/FilterToolbar";
import { Checkbox } from "../components/Checkbox";
import { Select } from "../components/Select";
import { SharedVariables } from "../components/SharedVariables";
import { TeamQuota } from "../components/TeamQuota";
import { DeploymentPolicy } from "../components/DeploymentPolicy";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { projectsQuery, type Project } from "../api/projects";
import { nodesQuery } from "../api/queries";
import {
  invitationsQuery,
  membersQuery,
  rolesQuery,
  teamNodesQuery,
  useCreateInvitation,
  useCreateTeam,
  useRemoveMember,
  useRevokeInvitation,
  useSetTeamNodes,
  useUpdateMember,
  type CustomRole,
  type Member,
} from "../api/teams";
import type { TeamMembership, TeamRole } from "../api/types";
import { GrantList, GrantsEditor, SharedNodeWarning } from "../components/Access";
import { fromGrantRows, toGrantRows, type GrantRow } from "../lib/grants";
import { ConfirmDialog, Dialog } from "../components/ConfirmDialog";
import { CopyButton } from "../components/CopyButton";
import { ExpiryTime, RelativeTime } from "../components/RelativeTime";
import { NodeStateLabel } from "../components/status";
import { CustomRoles, TeamSecondFactor } from "../components/TeamSecurity";
import { Button, EmptyState, Field, LoadingRows, Notice, PageHeader, QueryError, Section, SettingRows } from "../components/ui";
import { countLabel } from "../lib/hierarchy";
import { isManaged, provenanceLabel } from "../lib/directory";
import { currentTeam, memberManagement, teamRoleDescriptions, teamRoleLabels, type MemberManagement } from "../lib/permissions";
import { useOnline, useReviewed } from "../lib/hooks";
import { useSession, useSwitchTeam } from "../lib/session";
import { inputClass, listLinkClass, tableHeadClass, tableRowClass } from "../lib/styles";
import { TemplateRepositories } from "../components/TemplateRepositories";

function RoleSelect({ id, value, onChange, allowOwner }: { id: string; value: TeamRole; onChange: (role: TeamRole) => void; allowOwner: boolean }) {
  return (
    <Field id={id} label="Team role" hint={teamRoleDescriptions[value]}>
      <Select id={id} className={`${inputClass} sm:max-w-xs`} value={value} onChange={(event) => onChange(event.target.value as TeamRole)} aria-describedby={`${id}-hint`}>
        {allowOwner && <option value="owner">{teamRoleLabels.owner}</option>}
        <option value="admin">{teamRoleLabels.admin}</option>
        <option value="member">{teamRoleLabels.member}</option>
      </Select>
    </Field>
  );
}

function MemberEditor({ team, member, projects, customRoles, management, onClose }: { team: TeamMembership; member: Member; projects: Project[]; customRoles?: CustomRole[]; management: MemberManagement; onClose: () => void }) {
  const id = useId();
  const online = useOnline();
  const update = useUpdateMember(team.id);
  const [role, setRole] = useState<TeamRole>(member.role);
  const [grants, setGrants] = useState<GrantRow[]>(() => toGrantRows(member.grants));
  return (
    <form
      className="space-y-4 border-t border-line bg-panel p-4"
      onSubmit={(event) => {
        event.preventDefault();
        update.mutate({ userId: member.user_id, role, grants: role === "member" ? fromGrantRows(grants) : [] }, { onSuccess: onClose });
      }}
    >
      {/* Delegated managers can change an ordinary member's grants but never promote them. */}
      {management === "full" && <RoleSelect id={`${id}-role`} value={role} onChange={setRole} allowOwner={team.role === "owner"} />}
      {role === "member" && <GrantsEditor teamId={team.id} teamName={team.name} projects={projects} grants={grants} onChange={setGrants} customRoles={customRoles} />}
      {update.isError && <Notice tone="error" title="Could not update the member">{errorMessage(update.error)}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={update.isPending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!online} pending={update.isPending}>
          Save access
        </Button>
      </div>
    </form>
  );
}

function PromoteDialog({ team, member, pending, onConfirm, onCancel }: { team: TeamMembership; member: Member; pending: boolean; onConfirm: () => void; onCancel: () => void }) {
  const reviewed = useReviewed({ email: member.email, source: provenanceLabel(member.managed_by) });
  return (
    <ConfirmDialog open title={`Make ${reviewed.email} a local owner?`} confirmLabel="Make local owner" pending={pending} onCancel={onCancel} onConfirm={onConfirm}>
      <p>
        They become an owner of {team.name}, and stay one even if {reviewed.source} later removes their access. Use this to recover control of a team whose owners come only from a directory.
      </p>
    </ConfirmDialog>
  );
}

export function Members({ team, projects, customRoles, management }: { team: TeamMembership; projects: Project[]; customRoles?: CustomRole[]; management: MemberManagement }) {
  const session = useSession();
  const members = useQuery(membersQuery(team.id));
  const remove = useRemoveMember(team.id);
  const promote = useUpdateMember(team.id);
  const [promoting, setPromoting] = useState<Member | null>(null);
  const canPromote = team.role === "owner" || session?.is_admin === true;
  const online = useOnline();
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);

  if (members.isPending) return <LoadingRows label="Loading members" rows={2} />;
  if (members.isError) {
    return (
      <div className="p-3">
        <QueryError what="members" error={members.error} onRetry={() => void members.refetch()} retrying={members.isFetching} />
      </div>
    );
  }
  const filtered = members.data.filter(member =>
    (!source || isManaged(member.managed_by) === (source === "managed")) &&
    [member.name, member.email, member.role].some(value => value?.toLowerCase().includes(search.trim().toLowerCase()))
  );
  const filtering = Boolean(search.trim() || source);
  const reset = () => {
    setSearch("");
    setSource("");
  };
  return (
    <>
      <FilterToolbar
        label="Filter members"
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search name, email or role"
        active={filtering}
        onReset={reset}
        summary={filtering ? `${filtered.length} of ${countLabel(members.data.length, "member")}` : countLabel(members.data.length, "member")}
      >
        <FilterSelect id="member-source" label="Membership source" value={source} onChange={setSource}>
          <option value="">All sources</option>
          <option value="managed">Directory-managed</option>
          <option value="manual">Manual memberships</option>
        </FilterSelect>
      </FilterToolbar>
      {!filtered.length && <NoMatches what="members" onReset={reset} />}
      {promote.isError && (
        <div className="p-3">
          <Notice tone="error" title="Could not make the member a local owner">
            {errorMessage(promote.error)}
          </Notice>
        </div>
      )}
      {remove.isError && (
        <div className="p-3">
          <Notice tone="error" title="Could not remove the member">
            {errorMessage(remove.error)}
          </Notice>
        </div>
      )}
      <ul className="divide-y divide-line">
        {filtered.map((member) => {
          const self = member.user_id === session?.user_id;
          // The API refuses to remove the last owner, so explain that instead of offering a failing action.
          const lastOwner = member.role === "owner" && members.data.filter((item) => item.role === "owner").length === 1;
          // The API refuses delegated managers any change to owners and admins.
          const protectedMember = management !== "full" && member.role !== "member";
          // The API refuses ordinary edits of directory-managed memberships; only an owner's promotion to local owner is allowed.
          const managed = isManaged(member.managed_by);
          return (
            <li key={member.user_id}>
              <div className="grid items-start gap-x-6 gap-y-2 px-4 py-3 md:grid-cols-[1fr_1fr_14rem]">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium break-words text-fg">
                    {member.name || member.email}
                    {member.user_id === session?.user_id && <span className="ml-2 text-xs font-normal text-fg-subtle">You</span>}
                  </p>
                  <p className="text-xs break-all text-fg-muted">{member.email}</p>
                  <p className="text-xs text-fg-subtle">{managed ? `Managed by ${provenanceLabel(member.managed_by)}` : "Added manually"}</p>
                </div>
                <div className="min-w-0 text-[13px] text-fg-muted sm:max-w-sm">
                  <p className="text-fg">{teamRoleLabels[member.role]}</p>
                  {member.role === "member" ? <GrantList grants={member.grants} projects={projects} teamName={team.name} customRoles={customRoles} /> : <p className="text-xs">Full team access</p>}
                </div>
                {managed ? (
                  <div className="flex min-w-0 flex-col items-start gap-1.5 sm:max-w-56 sm:items-end">
                    <p className="text-xs text-fg-muted sm:text-right">Change the directory's group mappings to edit or remove this member.</p>
                    {canPromote && (
                      <Button variant="ghost" size="sm" disabled={!online} pending={promote.isPending && promote.variables.userId === member.user_id} onClick={() => { promote.reset(); setPromoting(member); }}>
                        Make local owner<span className="sr-only"> {member.email}</span>
                      </Button>
                    )}
                  </div>
                ) : protectedMember ? (
                  <p className="self-center text-xs text-fg-muted">Managed by owners and admins</p>
                ) : (
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" disabled={!online || editing === member.user_id} onClick={() => setEditing(member.user_id)}>
                    Edit<span className="sr-only"> {member.email}</span>
                  </Button>
                  {lastOwner ? (
                    <p className="self-center text-xs text-fg-muted">Last owner, cannot be removed</p>
                  ) : (
                    <Button variant="ghost" size="sm" disabled={!online || remove.isPending} onClick={() => setRemoving(member)}>
                      {self ? "Leave team" : <>Remove<span className="sr-only"> {member.email}</span></>}
                    </Button>
                  )}
                </div>
                )}
              </div>
              {editing === member.user_id && <MemberEditor team={team} member={member} projects={projects} customRoles={customRoles} management={management} onClose={() => setEditing(null)} />}
            </li>
          );
        })}
      </ul>
      {promoting && (
        <PromoteDialog
          team={team}
          member={promoting}
          pending={promote.isPending}
          onCancel={() => setPromoting(null)}
          onConfirm={() => promote.mutate({ userId: promoting.user_id, role: "owner", grants: [] }, { onSettled: () => setPromoting(null) })}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        title={removing?.user_id === session?.user_id ? `Leave ${team.name}?` : `Remove ${removing?.email ?? "member"}?`}
        confirmLabel={removing?.user_id === session?.user_id ? "Leave team" : "Remove member"}
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) remove.mutate(removing.user_id);
          setRemoving(null);
        }}
      >
        {removing?.user_id === session?.user_id
          ? "You lose access to this team's projects immediately. Your account and other team memberships are not affected."
          : "They lose access to this team's projects immediately. Their account and other team memberships are not affected. Cove refuses to remove the last owner."}
      </ConfirmDialog>
    </>
  );
}

function InviteForm({ team, projects, customRoles, management, onDone }: { onDone: () => void; team: TeamMembership; projects: Project[]; customRoles?: CustomRole[]; management: MemberManagement }) {
  const id = useId();
  const online = useOnline();
  const create = useCreateInvitation(team.id);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "member">("member");
  const [grants, setGrants] = useState<GrantRow[]>([]);

  if (create.data) {
    return (
      <div className="space-y-3">
        <Notice tone={create.data.email_sent ? "success" : "info"} title={create.data.email_sent ? "Invitation emailed" : "Email was not sent; share this link privately"}>
          {create.data.email_sent ? "The link below was also emailed. " : ""}
          Treat the link like a password until it expires: whoever opens it can create a new account with it. If {email.trim()} already has an account,
          they must sign in as that address to accept.
        </Notice>
        <Field id={`${id}-link`} label="Invitation link" hint={<>Expires <RelativeTime value={create.data.expires_at} />. It is not shown again.</>}>
          <input id={`${id}-link`} className={`${inputClass} font-mono`} readOnly value={create.data.url} aria-describedby={`${id}-link-hint`} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={create.data.url} label="Copy link" />
          <Button
            onClick={() => {
              onDone();
            }}
          >
            Done
          </Button>
        </div>
      </div>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    create.mutate({ email: email.trim(), role, grants: role === "member" ? fromGrantRows(grants) : [] });
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <SettingRows>
      <Field layout="row" id={`${id}-email`} label="Email">
        <input id={`${id}-email`} className={inputClass} type="email" required autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} />
      </Field>
      {management === "full" && (
        <Field layout="row" id={`${id}-role`} label="Team role" hint={teamRoleDescriptions[role]}>
          <Select id={`${id}-role`} className={inputClass} value={role} onChange={(event) => setRole(event.target.value as "admin" | "member")} aria-describedby={`${id}-role-hint`}>
            <option value="member">{teamRoleLabels.member}</option>
            <option value="admin">{teamRoleLabels.admin}</option>
          </Select>
        </Field>
      )}
      </SettingRows>
      {role === "member" && <GrantsEditor teamId={team.id} teamName={team.name} projects={projects} grants={grants} onChange={setGrants} customRoles={customRoles} />}
      {create.isError && <Notice tone="error" title="Could not create the invitation">{errorMessage(create.error)}</Notice>}
      <div className="flex justify-end border-t border-line pt-4">
        <Button type="submit" variant="primary" disabled={!online} pending={create.isPending}>
          Create invitation
        </Button>
      </div>
    </form>
  );
}

function PendingInvitations({ team, projects, customRoles }: { team: TeamMembership; projects: Project[]; customRoles?: CustomRole[] }) {
  const invitations = useQuery(invitationsQuery(team.id));
  const revoke = useRevokeInvitation(team.id);
  const online = useOnline();
  if (invitations.isPending) return <LoadingRows label="Loading invitations" rows={1} />;
  if (invitations.isError) {
    return (
      <div className="p-3">
        <QueryError what="invitations" error={invitations.error} onRetry={() => void invitations.refetch()} retrying={invitations.isFetching} />
      </div>
    );
  }
  if (invitations.data.length === 0) return <p className="px-4 py-3 text-[13px] text-fg-muted">No pending invitations.</p>;
  return (
    <>
      {revoke.isError && (
        <div className="p-3">
          <Notice tone="error" title="Could not revoke the invitation">
            {errorMessage(revoke.error)}
          </Notice>
        </div>
      )}
      <ul className="divide-y divide-line">
        {invitations.data.map((invitation) => (
          <li key={invitation.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 px-4 py-3 text-[13px]">
            <div className="min-w-0">
              <p className="font-medium break-all text-fg">{invitation.email}</p>
              <p className="text-xs text-fg-muted">
                {teamRoleLabels[invitation.role]} · <ExpiryTime value={invitation.expires_at} />
              </p>
            </div>
            {invitation.role === "member" && (
              <div className="min-w-0 text-fg-muted sm:max-w-sm">
                <GrantList grants={invitation.grants} projects={projects} teamName={team.name} customRoles={customRoles} />
              </div>
            )}
            <Button variant="ghost" size="sm" disabled={!online} pending={revoke.isPending && revoke.variables === invitation.id} onClick={() => revoke.mutate(invitation.id)}>
              Revoke<span className="sr-only"> invitation for {invitation.email}</span>
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

function TeamNodes({ team }: { team: TeamMembership }) {
  const session = useSession();
  const admin = session?.is_admin ?? false;
  // Instance administrators see every node; everyone else is only sent the nodes assigned to the team.
  const assigned = useQuery({ ...teamNodesQuery(team.id), enabled: admin });
  const nodes = useQuery(nodesQuery);
  const save = useSetTeamNodes(team.id);
  const online = useOnline();
  const [selection, setSelection] = useState<Set<string> | null>(null);

  if ((admin && assigned.isPending) || nodes.isPending) return <LoadingRows label="Loading nodes" rows={2} />;
  if (assigned.isError || nodes.isError) {
    const failed = assigned.isError ? assigned : nodes;
    return (
      <div className="p-3">
        <QueryError what="team nodes" error={failed.error} onRetry={() => void failed.refetch()} retrying={failed.isFetching} />
      </div>
    );
  }

  if (selection) {
    return (
      <form
        className="space-y-3 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate([...selection], { onSuccess: () => setSelection(null) });
        }}
      >
        <fieldset className="space-y-2">
          <legend className="mb-1 text-[13px] font-medium text-fg">Nodes this team can deploy to</legend>
          {nodes.data.map((node) => (
            <label key={node.id} className="flex items-center gap-2.5 text-[13px]">
              <Checkbox
                checked={selection.has(node.id)}
                onChange={(event) => {
                  const next = new Set(selection);
                  if (event.target.checked) next.add(node.id);
                  else next.delete(node.id);
                  setSelection(next);
                }}
              />
              {node.name}
              <NodeStateLabel state={node.state} />
            </label>
          ))}
        </fieldset>
        {save.isError && <Notice tone="error" title="Could not save team nodes">{errorMessage(save.error)}</Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setSelection(null)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!online} pending={save.isPending}>
            Save nodes
          </Button>
        </div>
      </form>
    );
  }

  const ids = new Set(assigned.data);
  const available = admin ? nodes.data.filter((node) => ids.has(node.id)) : nodes.data;
  return (
    <div>
      {available.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-fg-muted">No nodes are assigned to this team. {admin ? "Assign nodes so the team can create resources." : "Ask an instance administrator to assign one."}</p>
      ) : (
        <ul className="divide-y divide-line">
          {available.map((node) => (
            <li key={node.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
              <Link to="/nodes/$nodeId" params={{ nodeId: node.id }} className={listLinkClass}>
                {node.name}
              </Link>
              <NodeStateLabel state={node.state} />
            </li>
          ))}
        </ul>
      )}
      {admin && (
        <div className="flex justify-end border-t border-line px-4 py-3">
          <Button onClick={() => setSelection(new Set(assigned.data))}>Change nodes</Button>
        </div>
      )}
    </div>
  );
}

function YourAccess({ team, projects, customRoles }: { team: TeamMembership; projects: Project[] | undefined; customRoles?: CustomRole[] }) {
  return (
    <table className="w-full text-left text-[13px]">
      <caption className="sr-only">Your access</caption>
      <thead>
        <tr className={tableHeadClass}>
          <th scope="col" className="py-2 pr-4 pl-4 font-medium">
            Role
          </th>
          <th scope="col" className="py-2 pr-4 font-medium">
            Access
          </th>
        </tr>
      </thead>
      <tbody>
        <tr className={tableRowClass}>
          <td className="py-2.5 pr-4 pl-4 align-top">{teamRoleLabels[team.role]}</td>
          <td className="py-2.5 pr-4 text-fg-muted">{team.role === "member" ? <GrantList grants={team.grants} projects={projects} teamName={team.name} customRoles={customRoles} /> : "Full team access, including members and invitations"}</td>
        </tr>
      </tbody>
    </table>
  );
}

function CreateTeam() {
  const id = useId();
  const online = useOnline();
  const create = useCreateTeam();
  const switchTeam = useSwitchTeam();
  const [name, setName] = useState("");
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate(name.trim(), { onSuccess: ({ id: teamId }) => switchTeam(teamId) });
      }}
    >
      <Field layout="row" id={`${id}-name`} label="Team name" hint="You become its owner. Teams do not share projects.">
        <input id={`${id}-name`} className={inputClass} required pattern=".*\S.*" title="Enter a team name" maxLength={120} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} aria-describedby={`${id}-name-hint`} />
      </Field>
      {create.isError && (
        <Notice tone="error" title="Could not create the team">
          {errorMessage(create.error)}
        </Notice>
      )}
      <div className="flex justify-end border-t border-line pt-4">
        <Button type="submit" disabled={!online} pending={create.isPending}>
          Create team
        </Button>
      </div>
    </form>
  );
}

export function TeamPage() {
  const [selectedView, setView] = useState("People");
  const [inviting, setInviting] = useState(false);
  const session = useSession();
  const projects = useQuery(projectsQuery);
  const team = currentTeam(session);
  const member = session?.teams.some((item) => item.id === team?.id) ?? false;
  const management = memberManagement(session);
  // Custom role names are readable by owners, admins and team-wide member managers; everyone else sees a generic label.
  const roles = useQuery({ ...rolesQuery(team?.id ?? ""), enabled: Boolean(team) && management !== "none" });

  if (!team) {
    return (
      <>
        <PageHeader icon={<Users aria-hidden />} title="Team" />
        <EmptyState title="You are not in a team yet">Create a team, or accept an invitation from a team owner or admin.</EmptyState>
        <Section title="Create a team">
          <CreateTeam />
        </Section>
      </>
    );
  }

  const manager = management === "full";
  const view = management === "full" || selectedView === "Nodes" ? selectedView : "People";
  const owner = team.role === "owner" || Boolean(session?.is_admin);
  const role = member ? teamRoleLabels[team.role] : "Instance administrator";
  return (
    <>
      <PageHeader
        tabs={
          <ViewSwitcher
            label="Team settings"
            value={view}
            onChange={setView}
            options={["People", ...(manager ? ["Roles"] : []), "Nodes", ...(manager ? ["Policies", "Variables and templates"] : [])].map((label) => ({
              value: label,
              label: manager && label === "Nodes" ? "Nodes and quotas" : label,
            }))}
          />
        }
        actions={
          management !== "none" && (
            <Button
              variant="primary"
              onClick={() => {
                setView("People");
                setInviting(true);
              }}
            >
              Invite member
            </Button>
          )
        }
        icon={<Users aria-hidden />}
        title={team.name}
        description={`Your role: ${role}. Projects, resources and API tokens belong to the selected team.`}
      />
      <div hidden={view !== "People"}>
        {!manager && (
          <Section title="Your access" flush>
            <YourAccess team={team} projects={projects.data} customRoles={roles.data?.roles} />
          </Section>
        )}
        {management !== "none" && projects.isError && (
          <div className="px-4 pt-5 sm:px-6">
            <QueryError what="projects" error={projects.error} onRetry={() => void projects.refetch()} retrying={projects.isFetching} />
          </div>
        )}

        {management !== "none" && (
          <div className="space-y-5">
            <Section
              title="Members"
              description={
                manager
                  ? "Owners and admins manage everything in the team. Members only see what their grants cover."
                  : "Your role lets you invite members and change members' grants. Owners and admins are managed by team owners and admins."
              }
              flush
            >
              <Members team={team} projects={projects.data ?? []} customRoles={roles.data?.roles} management={management} />
            </Section>
            <Dialog drawer open={inviting} title="Invite member" onClose={() => setInviting(false)}>
              <p className="mb-4">Invitations work even when registration is closed.</p>
              <InviteForm onDone={() => setInviting(false)} team={team} projects={projects.data ?? []} customRoles={roles.data?.roles} management={management} />
            </Dialog>
            <Section title="Pending invitations" flush>
              <PendingInvitations team={team} projects={projects.data ?? []} customRoles={roles.data?.roles} />
            </Section>
          </div>
        )}
        <Section title="Create another team">
          <CreateTeam />
        </Section>
      </div>
      {manager && (
        <div hidden={view !== "Roles"}>
          <CustomRoles team={team} />
        </div>
      )}
      <div hidden={view !== "Nodes"}>
        <Section title="Nodes" description="Instance administrators decide which shared nodes each team can deploy to." flush>
          <div className="border-b border-line p-3">
            <SharedNodeWarning />
          </div>
          <TeamNodes team={team} />
        </Section>
        <ResourceDefaultsSection key={team.id} target={{ scope: "team" }} canEdit={manager} />
        {manager && <TeamQuota teamId={team.id} admin={Boolean(session?.is_admin)} />}
      </div>
      <div hidden={view !== "Policies"}>
        {manager && <TeamTimezone key={team.id} teamId={team.id} />}
        {manager && <TeamSecondFactor team={team} canChange={owner} />}
        {manager && <DeploymentPolicy scope="team" id={team.id} />}
      </div>
      <div hidden={view !== "Variables and templates"}>
        {manager && <SharedVariables scope="team" />}
        {manager && <TemplateRepositories scope={{ kind: "team", teamId: team.id }} />}
      </div>
    </>
  );
}
