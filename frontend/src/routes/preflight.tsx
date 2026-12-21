import { CapacityPanel } from "../components/CapacityCheck";
import { ConfigurationLinks } from "../components/ConfigurationLinks";
import { useState } from "react";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { useMutation } from "@tanstack/react-query";
import { request, errorMessage } from "../api/client";
import { Button, Notice, Section } from "../components/ui";
import { useOnline } from "../lib/hooks";
import { can } from "../lib/permissions";
import { useResource } from "./workload-detail";
interface Report { revision?: string; checks: { name: string; state: "pass" | "warning" | "error"; message: string }[] }
export function ResourcePreflight() {
  const resource = useResource();
  const online = useOnline();
  const check = useMutation({ mutationFn: () => request<Report>("POST", `/api/workloads/${resource.id}/preflight`), networkMode: "always" });
  const [filter, setFilter] = useState<"all" | "attention" | "passed">("all");
  const checks = check.data?.checks ?? [];
  const passed = checks.filter(item => item.state === "pass").length;
  const groups = [
    { title: "Fix first", items: checks.filter(item => item.state === "error") },
    { title: "Review before deploying", items: checks.filter(item => item.state === "warning" && item.name !== "Runtime") },
    { title: "Inspection limits", items: checks.filter(item => item.state === "warning" && item.name === "Runtime") },
    { title: "Passed checks", items: checks.filter(item => item.state === "pass") },
  ];
  const visible = groups.filter(group => group.items.length && (filter === "all" || (group.items[0]?.state === "pass") === (filter === "passed")));
  return <><Section width="form" title="Deployment preflight" description="Inspect the saved configuration on its worker before deploying. This can fetch Git source and image manifests, but does not build images or start, stop, or replace containers.">
    <div className="space-y-4">
      {!check.data && !check.isPending && <dl className="divide-y divide-line text-[13px]">
        <div className="grid gap-1 py-3 sm:grid-cols-3"><dt>Checks</dt><dd className="text-fg-muted sm:col-span-2">Worker, source, Compose, mounts and image access</dd></div>
        <div className="grid gap-1 py-3 sm:grid-cols-3"><dt>Outside this inspection</dt><dd className="text-fg-muted sm:col-span-2">Application health and data migrations</dd></div>
      </dl>}
      {!online && <Notice tone="warn">Reconnect to inspect this resource.</Notice>}
      {!can(resource.permissions, "edit") && <Notice>Editor access is required to run preflight.</Notice>}
      <Button variant="primary" disabled={!online || !can(resource.permissions, "edit")} pending={check.isPending} onClick={() => { setFilter("all"); check.mutate(); }}>{check.data ? "Run again" : "Run preflight"}</Button>
      {check.isPending && <p role="status" className="text-sm text-fg-muted">Checking the worker, source, Compose configuration, mounts, and image access. This can take two minutes.</p>}
      {check.error && <Notice title="Preflight unavailable" tone="error">{errorMessage(check.error)}</Notice>}
      {check.data && <><p className="text-xs text-fg-muted">Inspection snapshot. Configuration and worker state can change after this check.</p>{check.data.revision && <p className="break-all font-mono text-xs">Git revision: {check.data.revision}</p>}
        <ViewSwitcher label="Filter checks" value={filter} onChange={setFilter} options={[
          { value: "all", label: `All (${checks.length})` },
          { value: "attention", label: `Needs attention (${checks.length - passed})` },
          { value: "passed", label: `Passed (${passed})` },
        ]} />
        {!visible.length && <p className="text-xs text-fg-muted">No matching checks.</p>}
        {visible.map(group => <div key={group.title}>
          <h3 className="text-[13px] font-semibold">{group.title} ({group.items.length})</h3>
          <ul className="divide-y divide-line">
            {group.items.map((item, index) => <li key={index} className="space-y-1 break-words py-3">
              <p className={item.state === "error" ? "text-sm font-medium text-bad" : item.state === "warning" ? "text-sm font-medium text-warn" : "text-sm font-medium text-ok"}>
                {item.name}: {item.state === "pass" ? "Passed" : item.state === "error" ? "Failed" : "Review"}
              </p>
              <p className="text-[13px] text-fg-muted">{item.message}</p>
              {item.state !== "pass" && <CheckLinks name={item.name} id={resource.id} />}
            </li>)}
          </ul>
        </div>)}
      </>}
      <nav aria-label="Related configuration" className="border-t border-line pt-3">
        <ConfigurationLinks resourceId={resource.id} pages={["deployment-safety", "configuration-history", "troubleshooting"]} />
      </nav>
    </div>
  </Section>
  <Section width="form" title="Capacity" description="Compare the configured CPU and memory limits of every service and replica with what the node has available now. Read-only: nothing is queued, built or changed. Deploy runs this check too.">
    <CapacityPanel workloadId={resource.id} disabled={!online} />
  </Section></>;
}

function CheckLinks({ name, id }: { name: string; id: string }) {
  if (name.startsWith("Image:")) return <ConfigurationLinks resourceId={id} pages={["registry", "source"]} />;
  if (name === "Registry") return <ConfigurationLinks resourceId={id} pages={["registry"]} />;
  if (name === "Deployment safety") return <ConfigurationLinks resourceId={id} pages={["source", "deployment-safety"]} />;
  if (name === "Resource limits") return <ConfigurationLinks resourceId={id} pages={["limits", "source"]} />;
  if (name === "Compose") return <ConfigurationLinks resourceId={id} pages={["source", "environment"]} />;
  if (name === "Preview isolation") return <ConfigurationLinks resourceId={id} pages={["source", "previews"]} />;
  if (/^(Exposure:|Ports:|Mounts:|Host ports$|Git source$)/.test(name)) return <ConfigurationLinks resourceId={id} pages={["source"]} />;
  return null;
}
