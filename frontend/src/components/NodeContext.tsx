import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { Node } from "../api/types";
import { workloadsQuery } from "../api/queries";
import { projectsQuery } from "../api/projects";
import { findPlacement } from "../lib/hierarchy";
import { useNow } from "../lib/hooks";
import { listLinkClass } from "../lib/styles";
import { RelativeTime } from "./RelativeTime";
import { Meter, MeterGroup, Notice, QueryError, Section } from "./ui";

export function NodeResources({ nodeId }: { nodeId: string }) {
  const workloads = useQuery(workloadsQuery);
  const projects = useQuery(projectsQuery);
  if (workloads.isPending) return <p className="px-4 py-3 text-[13px] text-fg-muted">Loading resources</p>;
  if (workloads.isError) {
    return (
      <div className="p-3">
        <QueryError what="resources" error={workloads.error} onRetry={() => void workloads.refetch()} retrying={workloads.isFetching} />
      </div>
    );
  }
  const placed = workloads.data.filter((workload) => workload.node_id === nodeId);
  if (placed.length === 0) return <p className="px-4 py-3 text-[13px] text-fg-muted">No resources run on this node.</p>;
  return (
    <ul className="divide-y divide-line">
      {placed.map((workload) => {
        const placement = findPlacement(projects.data, workload.environment_id, workload.project_id);
        return (
          <li key={workload.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-4 py-2.5 text-[13px]">
            <Link to="/resources/$resourceId" params={{ resourceId: workload.id }} className={listLinkClass}>
              {workload.name}
            </Link>
            <span className="text-xs text-fg-muted">{placement ? `${placement.project.name} / ${placement.environment?.name ?? "Project resources"}` : "Project unavailable"}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function NodeUsage({ node }: { node: Node }) {
  const now = useNow(10_000);
  const metrics = node.capabilities?.metrics;
  const fresh = metrics && node.state === "ready" && now - new Date(metrics.sampled_at).getTime() < 180_000;
  const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
  return <Section title="Node usage" description="Host usage at the last probe. Disk covers the filesystem containing /var/lib/cove. Other mounts are listed under Mounted filesystems.">
    <div className="space-y-4">
      {fresh ? <>
        <MeterGroup label="Node usage" columns={3}>
          <Meter label="CPU" value={metrics.cpu_percent} limit={100} percentValue format={(value) => `${value.toFixed(1)}%`} />
          <Meter label="Memory used" value={metrics.memory_total - metrics.memory_available} limit={metrics.memory_total} format={gib} />
          <Meter label="Disk used" value={metrics.disk_total - metrics.disk_available} limit={metrics.disk_total} format={gib} detail={`${gib(metrics.disk_available)} available`} />
        </MeterGroup>
        <p className="text-xs text-fg-subtle">Sampled <RelativeTime value={metrics.sampled_at} />.</p>
      </> : <Notice>Current usage unavailable. Verify the node or upgrade its worker.</Notice>}
      {node.capabilities?.shared_host?.coolify_detected && <Notice tone="warn" title="Coolify also manages this host">Cove cannot verify Coolify cleanup settings from Docker. Before migration, pause legacy cleanup, auto-deploy, schedules and host patching. Coolify cleanup can remove unused Cove rollback images and unattached storage.</Notice>}
    </div>
  </Section>;
}
