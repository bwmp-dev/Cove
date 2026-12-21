import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { request } from "../api/client";
import { useState } from "react";
import { Dialog } from "./ConfirmDialog";
import { Button, QueryError, Section } from "./ui";

interface Delivery {
  operation_id: string;
  name: string;
  state: string;
  attempts: number;
  error: string;
}

export function NotificationHistory() {
  const [selected, setSelected] = useState<Delivery | null>(null);
  const history = useQuery({
    queryKey: ["notification-history"],
    queryFn: ({ signal }) => request<Delivery[]>("GET", "/api/notifications/history", undefined, signal),
    refetchInterval: 15000,
  });
  return (
    <Section title="Recent deliveries">
      {history.isError ? (
        <QueryError what="delivery history" error={history.error} onRetry={() => void history.refetch()} />
      ) : history.isPending ? (
        <p className="text-sm text-fg-muted">Loading deliveries…</p>
      ) : history.data.length === 0 ? (
        <p className="text-sm text-fg-muted">No deliveries yet. New operation results will appear here.</p>
      ) : (
        <ul className="divide-y divide-line">
          {history.data.map((entry) => (
            <li key={`${entry.operation_id}:${entry.name}`} className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px]">
              <div className="min-w-0">
                <Link to="/operations/$operationId" params={{ operationId: entry.operation_id }} className="font-medium break-words hover:underline">
                  {entry.name}
                </Link>
                <p className="text-xs text-fg-muted">
                  {entry.state} · {entry.attempts} attempts
                </p>
              </div>
              <Button size="sm" onClick={() => setSelected(entry)}>
                Details<span className="sr-only"> for {entry.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog drawer open={selected !== null} title="Delivery detail" onClose={() => setSelected(null)}>
        {selected && (
          <div className="space-y-3 break-words">
            <p className="font-medium text-fg">{selected.name}</p>
            <p>
              {selected.state} · {selected.attempts} attempts
            </p>
            {selected.error && <p className="text-bad">{selected.error}</p>}
            <Link to="/operations/$operationId" params={{ operationId: selected.operation_id }} className="inline-block text-fg underline underline-offset-4">
              Open operation
            </Link>
          </div>
        )}
      </Dialog>
    </Section>
  );
}
