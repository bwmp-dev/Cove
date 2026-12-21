import { groupNotificationEvents } from "../lib/notifications";
import { LogForwarders } from "../components/LogForwarders";
import { ThresholdRules } from "../components/ThresholdRules";
import { formatAbsolute } from "../lib/format";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { useState } from "react";
import { connectionsQuery } from "../api/connections";
import { Bell } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { request } from "../api/client";
import { NotificationHistory } from "../components/NotificationHistory";
import { Connections } from "../components/Connections";
import { Notice, PageHeader, QueryError, Section, SectionGrid } from "../components/ui";

type HealthAlert = { kind: string; subject: string; message: string; first_seen: string; checked_at: string; active: boolean };
function useHealthAlerts() {
  return useQuery({ queryKey: ["health-alerts"], queryFn: () => request<HealthAlert[]>("GET", "/api/notifications/health"), refetchInterval: 30_000 });
}

function HealthAlerts() {
  const query = useHealthAlerts();
  return (
    <Section
      title="Health alerts"
      description="Built-in health alerts confirm failures for two minutes and repeat at most daily. Threshold rules use their own confirmation and repeat times. A scheduled backup is overdue after two backup intervals without success. Channels receive alerts and recovery notices when they include health alerts or select specific health events."
    >
      {query.isPending ? (
        <p>Checking health alerts…</p>
      ) : query.isError ? (
        <QueryError what="health alerts" error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : query.data.length === 0 ? (
        <p className="text-sm text-fg-muted">No reported health alerts. Unavailable telemetry is not proof that a resource is healthy.</p>
      ) : (
        <ul className="space-y-3">
          {query.data.map((alert) => (
            <li key={`${alert.kind}:${alert.subject}`}>
              <Notice tone="warn" title={alert.active ? "Active alert" : "Confirming failure"}>
                {alert.message}
                <p className="mt-1 text-xs">Last checked {formatAbsolute(alert.checked_at)}</p>
              </Notice>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
function Routing() {
  const channels = useQuery(connectionsQuery("notifications"));
  if (channels.isPending) return <Section title="Event routing">Loading channels…</Section>;
  if (channels.isError)
    return (
      <Section title="Event routing">
        <QueryError what="channels" error={channels.error} onRetry={() => void channels.refetch()} retrying={channels.isFetching} />
      </Section>
    );
  const enabled = channels.data.filter(channel => channel.notification?.enabled);
  const selectedEvents = [...new Set(enabled.flatMap(channel => channel.notification?.events ?? []))];
  const events = { success: "Successful operations", failure: "Failed or canceled operations", health: "Health alerts and recovery" } as const;
  return (
    <Section title="Event routing" description="Only enabled channels receive events. Edit a channel to change its subscriptions." flush>
      <dl className="divide-y divide-line text-[13px]">
        {(["success", "failure", "health"] as const).map((event) => {
          const destinations = enabled.filter(channel => !channel.notification?.events?.length && channel.notification?.[event]);
          return (
            <div key={event} className="grid gap-1 px-4 py-3 sm:grid-cols-2">
              <dt className="font-medium">{events[event]}</dt>
              <dd className="break-words text-fg-muted">{destinations.map((channel) => channel.name).join(", ") || "No enabled channels"}</dd>
            </div>
          );
        })}
        {groupNotificationEvents(selectedEvents).map(group => (
          <div key={group.key} className="px-4 py-3">
            <dt className="font-medium">{group.title}</dt>
            <dd>
              {group.events.map(event => (
                <div key={event.value} className="grid gap-1 py-1 break-words sm:grid-cols-2">
                  <span>{event.label}</span>
                  <span className="text-fg-muted">{enabled.filter(channel => channel.notification?.events?.includes(event.value)).map(channel => channel.name).join(", ")}</span>
                </div>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

export function NotificationsPage() {
  const [view, setView] = useState("Channels");
  const alerts = useHealthAlerts();
  const active = alerts.data?.filter((alert) => alert.active).length ?? 0;
  return (
    <>
      <PageHeader
        icon={<Bell aria-hidden />}
        title="Notification settings"
        description="Choose which operation results and health events reach your team's webhooks, chat, push, incident and email channels."
        tabs={
          <ViewSwitcher
            value={view}
            onChange={setView}
            label="Notifications"
            options={["Channels", "Event routing", "Health alerts", "Threshold rules", "Log forwarding", "Delivery history"].map((label) => ({ value: label, label }))}
          />
        }
      />
      {view === "Channels" && alerts.data && alerts.data.length > 0 && (
        <div className="px-4 pt-5 sm:px-6">
          <Notice tone="warn" title={`${active} active health alerts, ${alerts.data.length - active} confirming`}>
            <button className="underline underline-offset-4" onClick={() => setView("Health alerts")}>
              View health alerts
            </button>
          </Notice>
        </div>
      )}
      <div hidden={view !== "Channels"}>
        <Connections kind="notifications" />
      </div>
      {view === "Event routing" && <Routing />}
      {view === "Health alerts" && <HealthAlerts />}
      <div hidden={view !== "Threshold rules"}><ThresholdRules /></div>
      <div hidden={view !== "Log forwarding"}><LogForwarders /></div>
      {view === "Delivery history" && (
        <SectionGrid>
          <HealthDeliveryHistory />
          <NotificationHistory />
        </SectionGrid>
      )}
    </>
  );
}

function HealthDeliveryHistory() {
  const query = useQuery({
    queryKey: ["health-deliveries"],
    queryFn: () =>
      request<{ id: string; name: string; event: string; state: string; attempts: number; error: string; created_at: string }[]>("GET", "/api/notifications/health-history"),
    refetchInterval: 30_000,
  });
  return (
    <Section title="Health notification history" description="Latest 50 deliveries; completed history is kept for 30 days.">
      {query.isPending ? (
        <p>Loading deliveries…</p>
      ) : query.isError ? (
        <QueryError what="health deliveries" error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : (
        <ul className="divide-y divide-line">
          {query.data.length === 0 && <li className="py-2 text-sm text-fg-muted">No health notifications yet.</li>}
          {query.data.map((delivery) => (
            <li key={delivery.id} className="py-2 text-sm">
              <p>
                {delivery.name} · {delivery.event} · {delivery.state}
              </p>
              <p className="text-xs text-fg-muted">
                {formatAbsolute(delivery.created_at)} · {delivery.attempts} attempts{delivery.error ? ` · ${delivery.error}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
