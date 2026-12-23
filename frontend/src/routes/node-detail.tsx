import { useQuery } from "@tanstack/react-query";
import { DeleteResource } from "../components/DeleteResource";
import { CleanupPreview } from "../components/CleanupPreview";
import { BuildCacheSection } from "../components/BuildCache";
import { ComposeAdoption, reviewFromHash } from "../components/ComposeAdoption";
import { NodeCleanup } from "../components/NodeCleanup";
import { NodeMounts } from "../components/NodeMounts";
import { getRouteApi, Link, useLocation } from "@tanstack/react-router";
import { KeyRound, Network, Pencil, RefreshCw, Server } from "lucide-react";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { useState } from "react";
import { errorMessage } from "../api/client";
import { useRenewEnrollment, useUpdateNode, useVerifyNode } from "../api/mutations";
import { nodesQuery } from "../api/queries";
import type { Node, NodeState } from "../api/types";
import { EnrollmentPanel } from "../components/EnrollmentPanel";
import { NodeLinks } from "../components/NodeLinks";
import { NodeMetricHistory } from "../components/MetricHistory";
import { NodeForm } from "../components/NodeForm";
import { ExpiryTime, RelativeTime } from "../components/RelativeTime";
import { NodeStateLabel } from "../components/status";
import { nodeStates } from "../lib/nodes";
import { NodeCost } from "../components/NodeCost";
import { NodeCloudOrigin } from "../components/NodeProviders";
import { NodeSSH } from "../components/NodeSSH";
import { HostSecurityUpdates } from "../components/HostSecurityUpdates";
import { NodeFirewall } from "../components/NodeFirewall";
import { NodeGPUs } from "../components/GPUs";
import { Breadcrumbs, Button, DefinitionList, EmptyState, LoadingRows, Notice, PageHeader, QueryError, Section } from "../components/ui";
import { NodeResources, NodeUsage } from "../components/NodeContext";
import { buttonClass } from "../lib/styles";
import { useSession } from "../lib/session";
import { SharedNodeWarning } from "../components/Access";
import { canVerify, nodeAddress } from "../lib/nodes";

const route = getRouteApi("/app/nodes/$nodeId");

function Capabilities({ node }: { node: Node }) {
  const capabilities = node.capabilities;
  if (!capabilities) {
    return <p className="text-[13px] text-fg-muted">No probe result yet. Verify the node after it registers.</p>;
  }
  const value = (text: string) => (text ? <span className="font-mono text-xs">{text}</span> : <span className="text-fg-subtle">Not detected</span>);
  return (
    <DefinitionList
      items={[
        { term: "Operating system", value: value(capabilities.os) },
        { term: "Architecture", value: value(capabilities.arch) },
        { term: "Docker", value: value(capabilities.docker) },
        { term: "Docker Compose", value: value(capabilities.compose) },
        { term: "Worker protocol", value: <span className="font-mono text-xs">{capabilities.protocol}</span> },
        { term: "Ready at last verification", value: capabilities.ready ? "Yes" : "No" },
      ]}
    />
  );
}

function NodeDetail({ node }: { node: Node }) {

  const verify = useVerifyNode();
  const update = useUpdateNode(node.id);
  const renew = useRenewEnrollment(node.id);
  const [editing, setEditing] = useState(false);
  const [renewedFrom, setRenewedFrom] = useState<NodeState>("pending");
  const ssh = node.mode === "ssh";
  const admin = useSession()?.is_admin ?? false;
  const hash = useLocation({ select: (location) => location.hash });
  const [view, setView] = useState(admin && reviewFromHash(hash) ? "Manage" : "Overview");
  const info = nodeStates[node.state];

  return (
    <>
      <PageHeader
        breadcrumbs={<Breadcrumbs><Link to="/nodes" className="rounded hover:text-fg">Nodes</Link>{node.name}</Breadcrumbs>}
        icon={<Server className="size-4" />}
        title={node.name}
        description={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <NodeStateLabel state={node.state} />
            <span className="font-mono text-xs">{nodeAddress(node)}</span>
          </span>
        }
        actions={
          admin && <>
            {ssh && !editing && (
              <Button variant="ghost" onClick={() => setEditing(true)}>
                <Pencil aria-hidden className="size-3.5" />
                Edit SSH details
              </Button>
            )}
            {ssh && !renew.data && (
              <Button
                variant="secondary"
                pending={renew.isPending}
                onClick={() => {
                  setRenewedFrom(node.state);
                  renew.mutate();
                }}
              >
                {!renew.isPending && <KeyRound aria-hidden className="size-3.5" />}
                New setup command
              </Button>
            )}
            {node.state === "ready" && node.capabilities?.terminal && <Link className={buttonClass("secondary")} to="/terminal" hash={node.id}>Open terminal</Link>}
            {canVerify(node) && (
              <Button variant="primary" pending={verify.isPending} onClick={() => verify.mutate(node.id)}>
                {!verify.isPending && <RefreshCw aria-hidden className="size-3.5" />}
                Verify
              </Button>
            )}
          </>
        }
      />

      {(verify.isError || verify.isSuccess || renew.isError || update.isSuccess) && (
        <div className="space-y-2 px-4 pt-4 sm:px-6" aria-live="polite">
          {verify.isError && (
            <Notice tone="error" title="Verification failed">
              {errorMessage(verify.error)}
            </Notice>
          )}
          {verify.isSuccess && (
            <Notice tone={verify.data.state === "ready" ? "success" : "warn"} title={`Verification finished: ${nodeStates[verify.data.state]?.label ?? verify.data.state}`}>
              {nodeStates[verify.data.state]?.description}
            </Notice>
          )}
          {renew.isError && (
            <Notice tone="error" title="Could not generate a setup command">
              {errorMessage(renew.error)}
            </Notice>
          )}
          {update.isSuccess && !editing && (
            <Notice tone="info" title="SSH details saved">
              Readiness was reset. Verify the node to confirm the main node can connect with the pinned host key.
            </Notice>
          )}
        </div>
      )}

      {node.state === "unreachable" && (
        <div className="px-4 pt-4 sm:px-6">
          <Notice tone="error" title="This node is unreachable">
            {nodeStates.unreachable.description} Operations for its resources wait until it can be reached again.
          </Notice>
        </div>
      )}

      {renew.data && (
        <EnrollmentPanel enrollment={renew.data} nodeId={node.id} initialState={renewedFrom} onClose={() => renew.reset()} />
      )}


        {editing && (
          <Section title="SSH details" description="Changing the address keeps the pinned host key. The node must be verified again.">
            <NodeForm
              initial={{ name: node.name, address: node.address, port: node.port }}
              disabled={update.isPending}
              onSubmit={(input) => update.mutate(input, { onSuccess: () => setEditing(false) })}
            >
              {update.isError && (
                <Notice tone="error" title="Could not save SSH details">
                  {errorMessage(update.error)}
                </Notice>
              )}
              <div className="flex items-center gap-2">
                <Button type="submit" variant="primary" pending={update.isPending}>
                  Save
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    update.reset();
                    setEditing(false);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </NodeForm>
          </Section>
        )}

      <div className="px-4 pt-3 sm:px-6">
        <ViewSwitcher label="Node details" value={view} onChange={setView}
          options={(admin ? ["Overview", "Resources", "Connection", "Manage"] : ["Overview", "Resources"]).map(label => ({ label, value: label }))} />
      </div>
      {view === "Overview" && <>
        <Section title="Status">
          {node.state !== "unreachable" && <p className="mb-2 text-[13px] text-fg-muted">{info?.description}</p>}
          <p className="text-xs text-fg-subtle">
            {node.last_checked_at ? (
              <>
                Connectivity last checked <RelativeTime value={node.last_checked_at} />. Cove re-checks nodes periodically.
              </>
            ) : (
              "Connectivity has not been checked yet."
            )}
          </p>
          {admin && node.state === "pending" && ssh && !renew.data && (
            <p className="mt-2 text-[13px] text-fg-muted">
              If the original setup command expired or failed, generate a new one. Earlier commands stop working.
            </p>
          )}
        </Section>

        {admin && <NodeUsage node={node} />}
        {admin && <HostSecurityUpdates node={node} />}
        <Section title="Capabilities" description="Reported by the worker during the last verification.">
          <Capabilities node={node} />
        </Section>
        <BuildCacheSection node={node} />
      {admin && (
        <Section title="Usage history" description="Host usage recorded by Cove from this node's worker." flush>
          <NodeMetricHistory nodeId={node.id} />
        </Section>
      )}

      </>}
      {view === "Connection" && admin && <>
        <div className="px-4 pt-5 sm:px-6"><SharedNodeWarning /></div>

        {admin && <Section title="Connection">
          {node.enrollment_expires_at && <p className="mb-3 text-xs text-fg-muted"><ExpiryTime subject="Setup command" value={node.enrollment_expires_at} />. Generate a new command if it has expired.</p>}
          <DefinitionList
            items={[
              { term: "Transport", value: ssh ? "SSH from the main node" : "Local socket on the main node" },
              ...(ssh
                ? [
                    { term: "Address", value: <span className="font-mono text-xs">{node.address}</span> },
                    { term: "Port", value: <span className="font-mono text-xs">{node.port}</span> },
                  ]
                : []),
              { term: "Node ID", value: <span className="font-mono text-xs">{node.id}</span> },
            ]}
          />
        </Section>}

        {admin && <NodeSSH node={node} verify={verify} />}

        {admin && <NodeCloudOrigin nodeId={node.id} />}

        {admin && <NodeCost nodeId={node.id} />}

        {admin && <NodeLinks nodeId={node.id} />}

      </>}
      {view === "Resources" && <Section title="Resources on this node" flush>
        <NodeResources nodeId={node.id} />
      </Section>}
      {view === "Manage" && admin && <>
          <Section title="Proxy configuration" description="Custom Traefik routers, middlewares, services and TLS settings alongside Cove's generated routes. Changes are validated before activation and apply to every team on this node.">
            <Link to="/nodes/$nodeId/proxy" params={{ nodeId: node.id }} className={buttonClass("secondary")}>
              <Network aria-hidden className="size-3.5" />
              Manage proxy configuration
            </Link>
          </Section>

        {node.capabilities?.scheduled_cleanup ? <NodeCleanup node={node} /> : <CleanupPreview nodeId={node.id} />}
        <ComposeAdoption node={node} initialReview={reviewFromHash(hash)} />
        <NodeMounts node={node} />
        <NodeFirewall node={node} />
        <NodeGPUs node={node} />
        <Section title="Danger zone" tone="danger">
          <DeleteResource kind="node" id={node.id} />
        </Section>
      </>}
    </>
  );
}

export function NodePage() {
  const { nodeId } = route.useParams();
  const nodes = useQuery(nodesQuery);

  if (nodes.isPending) return <LoadingRows label="Loading node" />;
  if (nodes.isError && !nodes.data) {
    return (
      <div className="px-4 py-5 sm:px-6">
        <QueryError what="the node" error={nodes.error} onRetry={() => void nodes.refetch()} retrying={nodes.isFetching} />
      </div>
    );
  }
  const node = nodes.data.find((item) => item.id === nodeId);
  if (!node) {
    return (
      <>
        <PageHeader icon={<Server aria-hidden />} breadcrumbs={<Breadcrumbs><Link to="/nodes" className="rounded hover:text-fg">Nodes</Link>Not found</Breadcrumbs>} title="Node not found" />
        <EmptyState title="This node does not exist">It may have been removed, or the link is incorrect.</EmptyState>
      </>
    );
  }
  return <NodeDetail key={node.id} node={node} />;
}
