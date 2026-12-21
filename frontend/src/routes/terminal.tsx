import type { Node as WorkerNode } from "../api/types";
import { NodeResources, NodeUsage } from "../components/NodeContext";
import { Link, useLocation } from "@tanstack/react-router";
import { CopyButton } from "../components/CopyButton";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { nodeAddress, platform } from "../lib/nodes";
import { NodeStateLabel } from "../components/status";
import { Dialog } from "../components/ConfirmDialog";
import { SquareTerminal } from "lucide-react";
import { Select } from "../components/Select";
import { useQuery } from "@tanstack/react-query";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { request, errorMessage } from "../api/client";
import { nodesQuery } from "../api/queries";
import { Button, EmptyState, Field, LoadingRows, Notice, PageHeader, QueryError, Section } from "../components/ui";
import { useSession } from "../lib/session";
import { inputClass, buttonClass } from "../lib/styles";

interface Output {
  id: string;
  data: string | null;
  offset: number;
  closed: boolean;
}

function terminalDocument(): Document {
  const nonce = document.querySelector<HTMLMetaElement>('meta[name="cove-style-nonce"]')?.content;
  // xterm creates dynamic style sheets. Give only those sheets the document's CSP nonce.
  return new Proxy(document, {
    get(target, property) {
      if (property === "createElement")
        return (tag: string, options?: ElementCreationOptions) => {
          const element = target.createElement(tag, options);
          if (nonce) {
            if (element instanceof HTMLStyleElement) element.nonce = nonce;
            // xterm's viewport creates its sheet through the global document, bypassing documentOverride.
            const append = element.appendChild.bind(element);
            element.appendChild = <T extends Node>(child: T): T => {
              if (child instanceof HTMLStyleElement) child.nonce = nonce;
              return append(child);
            };
          }
          return element;
        };
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value === "function") return (...args: unknown[]): unknown => Reflect.apply(value, target, args);
      return value;
    },
  });
}

function NodeTerminal({
  id,
  onDisconnect,
  onReconnect,
  pending,
}: {
  id: string;
  onDisconnect: () => void;
  onReconnect?: () => void;
  pending: boolean;
}) {
  const element = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  function press(data: string) {
    terminal.current?.input(data);
    terminal.current?.focus();
  }
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    if (!element.current) return;
    const term = new Terminal({
      documentOverride: terminalDocument(),
      disableStdin: true,
      cursorBlink: true,
      scrollback: 3000,
      fontSize: 13,
      theme: { background: "#101012", foreground: "#e7e7e9" },
    });
    terminal.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element.current);
    fit.fit();
    term.focus();
    let disposed = false;
    let closed = false;
    let offset = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let writes = Promise.resolve();
    const send = (body: { data?: string; columns?: number; rows?: number }) => {
      writes = writes
        .then(async () => {
          if (disposed || closed) return;
          await request("POST", `/api/terminal/${id}/input`, body);
        })
        .catch((reason: unknown) => {
          closed = true;
          if (!disposed) setError(errorMessage(reason));
        });
    };
    const input = term.onData((data) => {
      const bytes = new TextEncoder().encode(data);
      for (let start = 0; start < bytes.length; start += 8192) send({ data: btoa(String.fromCharCode(...bytes.slice(start, start + 8192))) });
    });
    const resize = new ResizeObserver(() => {
      if (!element.current?.clientWidth) return;
      fit.fit();
      send({ columns: term.cols, rows: term.rows });
    });
    resize.observe(element.current);
    async function poll() {
      if (disposed || closed) return;
      try {
        const output = await request<Output>("GET", `/api/terminal/${id}?offset=${offset}`);
        if (disposed) return;
        if (output.data) {
          const bytes = Uint8Array.from(atob(output.data), (character) => character.charCodeAt(0));
          await new Promise<void>((resolve) => term.write(bytes, resolve));
          if (disposed || closed) return;
          term.options.disableStdin = false;
        }
        offset = output.offset;
        if (output.closed) {
          closed = true;
          setEnded(true);
          return;
        }
        timer = setTimeout(() => void poll(), 300);
      } catch (reason) {
        closed = true;
        if (!disposed) setError(errorMessage(reason));
      }
    }
    void poll();
    return () => {
      terminal.current = null;
      disposed = true;
      clearTimeout(timer);
      input.dispose();
      resize.disconnect();
      term.dispose();
    };
  }, [id]);
  return (
    <Section title="Node shell" actions={<Button onClick={onDisconnect}>Disconnect</Button>}>
      {error && (
        <Notice tone="error" title="Terminal disconnected">
          {error}
        </Notice>
      )}
      {(ended || error) && (
        <Notice title="Session ended">
          Output stays in this tab until you close it. Start a fresh shell here or choose another node below.
          {onReconnect && (
            <Button className="mt-2 block" disabled={pending} onClick={onReconnect}>
              New shell on this node
            </Button>
          )}
        </Notice>
      )}
      <div className="flex flex-wrap gap-2 pt-2 sm:hidden pointer-coarse:flex">
        {(
          [
            ["Esc", "\x1b"],
            ["Tab", "\t"],
            ["Ctrl+C", "\x03"],
            ["Ctrl+D", "\x04"],
          ] as const
        ).map(([label, data]) => (
          <Button key={label} disabled={ended || !!error} size="sm" onClick={() => press(data)}>
            {label}
          </Button>
        ))}
      </div>
      <div ref={element} className="mt-3 h-[clamp(14rem,48dvh,36rem)] min-w-0 overflow-hidden" aria-label="Interactive node terminal" />
    </Section>
  );
}

function NodeContextDrawer({ worker, open, onClose }: { worker: WorkerNode; open: boolean; onClose: () => void }) {
  return (
    <Dialog drawer open={open} title={worker.name} onClose={onClose}>
      <div className="space-y-3 pt-3">
        <NodeStateLabel state={worker.state} />
        <p className="break-all font-mono">{nodeAddress(worker)}</p>
        <p>
          {platform(worker) ?? "Platform unavailable"} &middot; {worker.mode.toUpperCase()}
        </p>
        <p>
          Docker {worker.capabilities?.docker || "unknown"} &middot; Compose {worker.capabilities?.compose || "unknown"}
        </p>
        <div className="flex flex-wrap gap-2">
          <Link className={buttonClass("secondary")} to="/nodes/$nodeId" params={{ nodeId: worker.id }} target="_blank">
            Open node
          </Link>
          <CopyButton text={nodeAddress(worker)} label="Copy address" />
        </div>
      </div>
      <NodeUsage node={worker} />
      <Section title={"Running on " + worker.name} flush>
        <NodeResources nodeId={worker.id} />
      </Section>
    </Dialog>
  );
}

function TerminalControls() {
  const nodes = useQuery(nodesQuery);
  const hash = useLocation({ select: (location) => location.hash });
  const [node, setNode] = useState(hash);
  const [sessions, setSessions] = useState<{ id: string; node: string; name: string }[]>([]);
  const [context, setContext] = useState(false);
  const next = useRef(1);
  const [session, setSession] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeSessions = useRef(new Set<string>());
  function disconnect(id: string) {
    activeSessions.current.delete(id);
    void request("DELETE", `/api/terminal/${id}`).catch(() =>
      console.warn("Terminal disconnect could not be confirmed. The worker expires abandoned sessions."),
    );
  }
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const open = activeSessions.current;
    return () => {
      mounted.current = false;
      open.forEach(disconnect);
    };
  }, []);
  async function connect(target = node) {
    setPending(true);
    setError(null);
    try {
      const result = await request<Output>("POST", "/api/terminal", { node_id: target, columns: 100, rows: 24 });
      if (mounted.current) {
        activeSessions.current.add(result.id);
        const name = (nodes.data?.find((item) => item.id === target)?.name ?? target) + " - Shell " + next.current++;
        setSessions((previous) => [...previous, { id: result.id, node: target, name }]);
        setSession(result.id);
      } else disconnect(result.id);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }
  if (nodes.isPending) return <LoadingRows label="Loading nodes" />;
  if (nodes.isError && !nodes.data)
    return (
      <Section title="Nodes">
        <QueryError what="nodes" error={nodes.error} onRetry={() => void nodes.refetch()} retrying={nodes.isFetching} />
      </Section>
    );
  const available = nodes.data.filter((item) => item.state === "ready" && item.capabilities?.terminal);
  const current = sessions.find((item) => item.id === session)?.node ?? node;
  const worker = nodes.data.find((item) => item.id === current);
  return (
    <>
      {sessions.length > 0 && (
        <div className="px-4 pt-3 sm:px-6">
          <div className="hidden sm:block">
            <ViewSwitcher
              label="Sessions"
              options={sessions.map((item) => ({ value: item.id, label: item.name }))}
              value={session ?? ""}
              onChange={setSession}
            />
          </div>
          <div className="sm:hidden">
            <Select aria-label="Active shell" value={session ?? ""} onChange={(event) => setSession(event.target.value)}>
              {sessions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </div>
        </div>
      )}
      {sessions.map((item) => (
        <div key={item.id} hidden={item.id !== session}>
          <NodeTerminal
            id={item.id}
            pending={pending}
            onReconnect={available.some((option) => option.id === item.node) ? () => void connect(item.node) : undefined}
            onDisconnect={() => {
              disconnect(item.id);
              const remaining = sessions.filter((open) => open.id !== item.id);
              setSessions(remaining);
              setSession(remaining.at(-1)?.id ?? null);
            }}
          />
        </div>
      ))}
      <Section
        title={session ? "New session" : "Connect to a node"}
        description="The shell runs as the worker account, including its Docker access. Leaving this page closes all shells. Sessions end after five minutes disconnected, one hour total or 256 KiB of output. Cove records session open and close events only."
      >
        <div className="flex flex-wrap items-end gap-3">
          <Field id="terminal-node" label="Node">
            <Select id="terminal-node" className={inputClass} value={node} disabled={pending} onChange={(event) => setNode(event.target.value)}>
              <option value="">Select a node</option>
              {available.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="primary" disabled={!available.some((item) => item.id === node)} pending={pending} onClick={() => void connect()}>
            Connect
          </Button>
          {worker && <Button onClick={() => setContext(true)}>Node context</Button>}
        </div>
        {worker && (
          <NodeContextDrawer worker={worker} open={context} onClose={() => setContext(false)} />
        )}
        {!nodes.data.some((item) => item.capabilities?.terminal) && (
          <p className="mt-3 text-sm text-fg-muted">Upgrade and verify a worker to enable terminal access.</p>
        )}
        {error && (
          <Notice tone="error" title="Could not connect">
            {error}
          </Notice>
        )}
      </Section>
    </>
  );
}

export function TerminalPage() {
  const session = useSession();
  return (
    <>
      <PageHeader
        icon={<SquareTerminal aria-hidden />}
        title="Terminal"
        description="Interactive access to your nodes over Cove's authenticated SSH connection."
      />
      {session?.is_admin ? (
        <TerminalControls />
      ) : (
        <EmptyState title="Instance administrators only">Node shell access can affect all teams sharing a worker.</EmptyState>
      )}
    </>
  );
}
