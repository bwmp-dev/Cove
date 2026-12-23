import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { projectsQuery } from "../api/projects";
import { inventoryQuery, nodesQuery } from "../api/queries";
import type { HealthAlert } from "../api/types";
import { listLinkClass } from "../lib/styles";
import { RelativeTime } from "./RelativeTime";
import { Placement } from "./ResourceTable";
import { StatusLabel } from "./status";

// Alerts name only the resource or node, and resource names repeat across environments, so each row adds the placement.
export function HealthAlertList({ alerts }: { alerts: HealthAlert[] }) {
  const resources = useQuery(inventoryQuery);
  const projects = useQuery(projectsQuery);
  const nodes = useQuery(nodesQuery);
  return (
    <ul className="divide-y divide-line">
      {alerts.map((alert) => {
        const resource = resources.data?.find((item) => item.id === alert.subject);
        const node = nodes.data?.find((item) => item.id === alert.subject);
        const message = <span className="wrap-anywhere">{alert.message}</span>;
        return (
          <li key={`${alert.kind}:${alert.subject}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-[13px] hover:bg-raised">
            <div className="min-w-0 flex-1 basis-60">
              {resource ? (
                <Link to="/resources/$resourceId" params={{ resourceId: resource.id }} className={listLinkClass}>
                  {message}
                </Link>
              ) : node ? (
                <Link to="/nodes/$nodeId" params={{ nodeId: node.id }} className={listLinkClass}>
                  {message}
                </Link>
              ) : (
                message
              )}
              {resource && projects.data && (
                <p className="mt-0.5 text-xs wrap-anywhere text-fg-muted">
                  <Placement resource={resource} projects={projects.data} />
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <StatusLabel tone="warn" label={alert.active ? "Active" : "Confirming"} />
              <span className="text-xs text-fg-muted">
                Since <RelativeTime value={alert.first_seen} />, checked <RelativeTime value={alert.checked_at} />
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
