import { useQuery } from "@tanstack/react-query";
import { nodesQuery } from "../api/queries";
import { Checkbox } from "../components/Checkbox";
import { Server } from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { errorMessage } from "../api/client";
import { useCreateNode } from "../api/mutations";
import { EnrollmentPanel } from "../components/EnrollmentPanel";
import { NodeForm } from "../components/NodeForm";
import { Breadcrumbs, Button, EmptyState, Notice, PageHeader } from "../components/ui";
import { SharedNodeWarning } from "../components/Access";
import { useSession } from "../lib/session";
import { buttonClass } from "../lib/styles";

export function NewNodePage() {
  const create = useCreateNode();
  const nodes = useQuery({...nodesQuery, enabled: !!create.data});
  const worker = nodes.data?.find(item => item.id === create.data?.id);
  const stepIndex = !create.data ? 0 : worker && worker.state !== "pending" ? 2 : 1;
  const navigate = useNavigate();
  const admin = useSession()?.is_admin ?? false;
  if (!admin) {
    return (
      <>
        <PageHeader icon={<Server aria-hidden />} title="Add node" />
        <EmptyState title="Instance administrators only">Ask an instance administrator to add a node and assign it to this team.</EmptyState>
      </>
    );
  }

  return (
    <>
      <PageHeader
        icon={<Server aria-hidden />}
        breadcrumbs={<Breadcrumbs><Link to="/nodes" className="rounded hover:text-fg">Nodes</Link>Add node</Breadcrumbs>}
        title="Add node"
        description={
          <span className="block max-w-3xl">
            Requires a Linux amd64 or arm64 host with systemd and sudo access. On Ubuntu and Debian, and on RHEL, AlmaLinux, Rocky Linux and CentOS
            Stream 9 or 10, the installer adds Docker, Compose, Buildx, OpenSSH, curl, Git and jq when they are missing. Other systemd distributions
            need them preinstalled.
          </span>
        }
      />
      <ol aria-label="Enrollment progress" className="flex flex-wrap gap-4 border-b border-line px-4 pt-4 text-[13px] sm:px-6">
        {["Node details", "Run command", "Readiness"].map((step, i) => <li key={step} aria-current={i === stepIndex ? "step" : undefined} className="border-b-2 border-transparent pb-3 text-fg-muted aria-[current=step]:border-fg aria-[current=step]:text-fg">{i + 1}. {step}</li>)}
      </ol>
      {create.data ? (
        <EnrollmentPanel
          enrollment={create.data}
          nodeId={create.data.id}
          initialState="pending"
          onClose={() => {
            const id = create.data.id;
            create.reset();
            void navigate({ to: "/nodes/$nodeId", params: { nodeId: id } });
          }}
        />
      ) : (
        <div className="space-y-5 px-4 py-5 sm:px-6">
          <SharedNodeWarning />
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
          <NodeForm disabled={create.isPending} onSubmit={(input) => create.mutate(input)}>
            {create.isError && (
              <Notice tone="error" title="Could not create the node">
                {errorMessage(create.error)}
              </Notice>
            )}
            <div className="flex items-center gap-2">
              <Button type="submit" variant="primary" pending={create.isPending}>
                Generate setup command
              </Button>
              <Link to="/nodes" className={buttonClass("ghost")}>
                Cancel
              </Link>
            </div>
          </NodeForm>
          <fieldset className="space-y-3 text-[13px]">
            <legend className="mb-2 font-semibold">Worker requirements</legend>
            {["Linux with systemd", "OpenSSH server installed", "SSH reachable from the main node", "Outbound HTTPS access to Cove", "Interactive shell with sudo", "Docker and Compose v2 installed or apt available"].map(label =>
              <label className="flex items-start gap-2" key={label}><Checkbox />{label}</label>
            )}
            <p className="text-xs text-fg-muted">This checklist is for your reference and is never saved.</p>
          </fieldset>
          </div>
        </div>
      )}
    </>
  );
}
