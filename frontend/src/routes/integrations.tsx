import { GitConnections } from "../components/GitConnections";
import { SecretProviders } from "../components/SecretProviders";
import { githubAppQuery, cloudflareQuery, type AppInfo, type Zone } from "../api/integrations";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { countLabel } from "../lib/hierarchy";
import { Plug } from "lucide-react";
import { GitHubAppSetup } from "../components/GitHubApp";
import { CloudflareSettings } from "../components/Cloudflare";
import { StatusLabel } from "../components/status";
import { useSession } from "../lib/session";
import { Button, PageHeader, Section } from "../components/ui";

export function IntegrationsPage() {
  const [view, setView] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("cloudflare")) return "Cloudflare";
    if (params.has("github") || params.has("installation_id") || params.has("setup_action")) return "GitHub";
    return "Overview";
  });
  const github = useQuery(githubAppQuery);
  const dns = useQuery(cloudflareQuery);
  const zones = dns.data ?? [];
  const issues = zones.filter((zone) => zone.error);
  return (
    <>
      <PageHeader
        icon={<Plug aria-hidden />}
        title="Integrations"
        description="Share GitHub and Cloudflare access with teams. Other Git and secret providers belong to the current team."
        actions={
          view !== "Cloudflare" && (
            <Button variant="primary" onClick={() => setView("Cloudflare")}>
              Connect Cloudflare
            </Button>
          )
        }
        tabs={
          <ViewSwitcher
            label="Integration view"
            value={view}
            onChange={setView}
            options={["Overview", "GitHub", "Cloudflare", "Git providers", "Secret providers"].map((label) => ({ value: label, label }))}
          />
        }
      />
      <ProviderStatus github={github} dns={dns} issueCount={issues.length} setView={setView} />
      {view === "Overview" && (
        <>
          {issues.length > 0 && (
            <Section title="Needs attention" flush>
              <ul className="divide-y divide-line">
                {issues.map((zone) => (
                  <li key={zone.zone_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <div className="min-w-0 flex-1 basis-60 break-words text-[13px]">
                      <p className="font-medium">{zone.domain}</p>
                      <p className="text-xs text-warn">{zone.error}</p>
                    </div>
                    <Button size="sm" onClick={() => setView("Cloudflare")}>
                      Review DNS
                    </Button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <TeamSharing github={github} dns={dns} />
        </>
      )}
      <div hidden={view !== "GitHub"}>
        <Section title="GitHub App" description="Connect personal and organization repositories, then share them with teams." flush>
          <GitHubAppSetup />
        </Section>
      </div>
      <div hidden={view !== "Git providers"}>
        <Section title="Git providers" description="Connect GitLab, Gitea, Forgejo, Codeberg or Bitbucket Cloud with an access token. Connections belong to the current team." flush><GitConnections /></Section>
      </div>
      <div hidden={view !== "Secret providers"}>
        <Section title="Secret providers" description="Read deployment variables from Vault, OpenBao, Infisical, Doppler, 1Password or Bitwarden. Connections belong to the current team." flush><SecretProviders /></Section>
      </div>
      <div hidden={view !== "Cloudflare"}>
        <Section title="Cloudflare DNS" description="Keep DNS records for shared domains pointed at the workers that serve them." flush>
          <CloudflareSettings />
        </Section>
      </div>
    </>
  );
}

interface ProviderQueries {
  github: UseQueryResult<AppInfo>;
  dns: UseQueryResult<Zone[]>;
}

function GitHubStatus({ github }: Pick<ProviderQueries, "github">) {
  const accounts = github.data?.installations ?? [];
  return (
    <StatusLabel
      tone={github.isError ? "bad" : accounts.length ? "ok" : "neutral"}
      label={
        github.isPending ? "Checking" : github.isError ? "Unavailable" : github.data.configured ? countLabel(accounts.length, "account") : "Setup required"
      }
    />
  );
}

function ProviderStatus({ github, dns, issueCount, setView }: ProviderQueries & {
  issueCount: number;
  setView: (view: string) => void;
}) {
  const zones = dns.data ?? [];
  return (
    <section aria-label="Provider status" className="px-4 pt-5 sm:px-6">
      <div className="grid divide-y divide-line rounded-lg border border-line bg-surface text-[13px] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <button
          type="button"
          className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-raised"
          onClick={() => setView("GitHub")}
        >
          <span className="min-w-0">
            GitHub App
            {github.data?.slug && <span className="block break-all text-xs text-fg-muted">{github.data.slug}</span>}
          </span>
          <GitHubStatus github={github} />
        </button>
        <button
          type="button"
          className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-raised"
          onClick={() => setView("Cloudflare")}
        >
          Cloudflare DNS
          <StatusLabel
            tone={dns.isError ? "bad" : issueCount ? "warn" : "neutral"}
            label={
              dns.isPending
                ? "Checking"
                : dns.isError
                  ? "Unavailable"
                  : issueCount
                    ? `${countLabel(zones.length, "domain")} / ${issueCount} need review`
                    : countLabel(zones.length, "domain")
            }
          />
        </button>
      </div>
    </section>
  );
}

function TeamSharing({ github, dns }: ProviderQueries) {
  const accounts = github.data?.installations ?? [];
  const zones = dns.data ?? [];
  const session = useSession();
  const teamNames = new Map(session?.teams.map((team) => [team.id, team.name]));
  const sharedWith = (ids: string[]) => {
    if (!ids.length) return "Private";
    const names = ids.map((id) => teamNames.get(id));
    return names.every(Boolean) ? names.join(", ") : countLabel(ids.length, "team");
  };
  return (
    <Section title="Team sharing" description="Teams only receive access to shared repositories and domains. Credentials stay private." flush>
      <ul className="divide-y divide-line text-[13px]">
        {accounts.map((item) => (
          <li key={item.id} className="grid gap-1 px-4 py-3 break-words sm:grid-cols-2">
            <span>{item.account} repositories</span>
            <span className="text-fg-muted">
              {item.can_manage ? sharedWith(item.team_ids) : item.shared_with_current_team ? "Shared with this team" : "Not shared with this team"}
            </span>
          </li>
        ))}
        {zones.map((zone) => (
          <li key={zone.zone_id} className="grid gap-1 px-4 py-3 break-words sm:grid-cols-2">
            <span>
              {zone.domain}
              <span className="block text-xs text-fg-muted">{zone.enabled ? "Automatic DNS" : "DNS disabled"}</span>
            </span>
            <span className="text-fg-muted">{zone.can_manage ? sharedWith(zone.shares.map((share) => share.team_id)) : "Shared with this team"}</span>
          </li>
        ))}
        {!accounts.length && !zones.length && (
          <li className="px-4 py-3 text-fg-muted">
            {github.isPending || dns.isPending
              ? "Checking team access..."
              : github.isError || dns.isError
                ? "Open a provider to retry loading team access."
                : "Connect an account or domain to start sharing."}
          </li>
        )}
      </ul>
    </Section>
  );
}
