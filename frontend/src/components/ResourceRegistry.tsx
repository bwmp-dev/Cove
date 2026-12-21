import { Dialog } from "../components/ConfirmDialog";
import { Select } from "./Select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage, request } from "../api/client";
import { connectionsQuery, type Connection } from "../api/connections";
import { registryWebhookKey } from "../api/registry-webhook";
import { workloadRegistryQuery } from "../api/queries";
import { inputClass } from "../lib/styles";
import { useOnline } from "../lib/hooks";
import { Button, Field, LoadingRows, Notice, QueryError, Section } from "./ui";

interface RegistryProps {
  id: string;
  canEdit: boolean;
  busy: boolean;
}

export function ResourceRegistry(props: RegistryProps) {
  const query = useQuery(workloadRegistryQuery(props.id));
  const registries = useQuery(connectionsQuery("registries"));
  if (query.isError || registries.isError)
    return (
      <QueryError
        what="registry"
        error={query.error ?? registries.error}
        onRetry={() => {
          void query.refetch();
          void registries.refetch();
        }}
      />
    );
  if (!query.data || !registries.data) return <LoadingRows label="Loading registry" />;
  return <RegistryForm {...props} current={query.data.registry_id} options={registries.data} />;
}

function RegistryForm({ id, canEdit, busy, current, options }: RegistryProps & { current: string; options: Connection[] }) {
  const [selection, setSelection] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const client = useQueryClient();
  const online = useOnline();
  const save = useMutation({
    mutationFn: (registry_id: string) => request("PUT", `/api/workloads/${id}/registry`, { registry_id }),
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ["resource-registry", id] }), client.invalidateQueries({ queryKey: registryWebhookKey(id) })]);
      setSelection(null);
      setReview(false);
    },
  });
  const name = (key?: string) => registryName(options, key);
  const disabled = !online || busy || !canEdit || selection === null || selection === current;
  return (
    <Section width="form" title="Docker registry">
      <div className="space-y-3">
        <p className="break-all text-[13px]">Current registry · {name(current)}</p>
        <RegistrySelector current={current} options={options} selection={selection} disabled={!canEdit || busy} onChange={setSelection} />
        {canEdit && (
          <Button onClick={() => setReview(true)} disabled={disabled}>
            Review change
          </Button>
        )}
        {review && (
          <RegistryReview
            current={name(current)}
            next={selection ? name(selection) : null}
            pending={save.isPending}
            disabled={disabled}
            error={save.error}
            onBack={() => setReview(false)}
            onSave={() => {
              if (selection !== null) save.mutate(selection);
            }}
          />
        )}
        {!review && save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
        {save.isSuccess && selection === null && <p className="text-sm text-fg-muted">Registry saved.</p>}
      </div>
    </Section>
  );
}

function RegistryReview({
  current,
  next,
  pending,
  disabled,
  error,
  onBack,
  onSave,
}: {
  current: string;
  next: string | null;
  pending: boolean;
  disabled: boolean;
  error: Error | null;
  onBack: () => void;
  onSave: () => void;
}) {
  return (
    <Dialog
      drawer
      open
      title="Review registry change"
      onClose={onBack}
      footer={
        <>
          <Button onClick={onBack}>Back</Button>
          <Button variant="primary" onClick={onSave} pending={pending} disabled={disabled}>
            Save registry
          </Button>
        </>
      }
    >
      <dl className="divide-y divide-line break-all">
        <div className="py-3">
          <dt>Current</dt>
          <dd className="text-fg">{current}</dd>
        </div>
        <div className="py-3">
          <dt>Next deploy</dt>
          <dd className="text-fg">{next ?? "Public images"}</dd>
        </div>
      </dl>
      <p>Running containers keep their images. {next === null && "Private pulls may fail without credentials."}</p>
      {error && <Notice tone="error">{errorMessage(error)}</Notice>}
    </Dialog>
  );
}

function RegistrySelector({
  current,
  options,
  selection,
  disabled,
  onChange,
}: {
  current: string;
  options: Connection[];
  selection: string | null;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  return (
    <Field
      id="resource-registry"
      label="Registry credentials"
      hint="Used for private image pulls and builds on the next deployment. Credentials are not placed in your Compose file."
    >
      <Select id="resource-registry" className={inputClass} value={selection ?? current} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        <option value="">Public images (no credentials)</option>
        {options.map((registry) => (
          <option key={registry.id} value={registry.id}>
            {registry.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function registryName(registries: Connection[] | undefined, key?: string) {
  return key ? (registries?.find((item) => item.id === key)?.name ?? "Unavailable registry") : "Public images";
}
