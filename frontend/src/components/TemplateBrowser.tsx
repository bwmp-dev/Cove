import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, FileCode2, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { errorMessage, isStatus } from "../api/client";
import { entryKey, templatesQuery, useDeleteTeamTemplate, type CatalogueTemplate, type TemplateEntry, type TemplateEvidence, type TemplateVariable } from "../api/templates";
import { AbsoluteTime } from "./RelativeTime";
import { formatBytes } from "../lib/format";
import { useOnline } from "../lib/hooks";
import { useCurrentTeam } from "../lib/session";
import { describedBy, inputClass, linkClass } from "../lib/styles";
import { capabilityLabel, type TemplateSetupValues, originLabel, shortRevision } from "../lib/templates";
import { Checkbox } from "./Checkbox";
import { ConfirmDialog, Dialog } from "./ConfirmDialog";
import { FilterSelect, FilterToolbar, NoMatches } from "./FilterToolbar";
import { Select } from "./Select";
import { StatusLabel } from "./status";
import { Button, DefinitionList, Field, LoadingRows, MetaList, Notice, QueryError, Subsection } from "./ui";
import { ViewSwitcher } from "./ViewSwitcher";
import { ComposePreview } from "./WizardSteps";

// How the template is reached once deployed. Host access is listed first because it matters most.
function templateAccess(template: CatalogueTemplate): { label: string; warn: boolean } | null {
  if ((template.capabilities ?? []).length > 0) return { label: "Host access", warn: true };
  if (template.web?.route) return { label: "Public route", warn: false };
  if (template.web) return { label: "Internal only", warn: false };
  return null;
}

interface Filters {
  search: string;
  category: string;
  origin: string;
}

const noFilters: Filters = { search: "", category: "", origin: "" };

export function TemplateChooser({ selected, onSelect }: { selected: string | null; onSelect: (key: string) => void }) {
  const catalogue = useQuery(templatesQuery);
  const [filters, setFilters] = useState<Filters>(noFilters);
  const entries = catalogue.data?.templates ?? [];
  if (catalogue.isPending) return <LoadingRows label="Loading templates" rows={6} />;
  if (catalogue.isError)
    return (
      <div className="p-4">
        <QueryError what="the template catalogue" error={catalogue.error} onRetry={() => void catalogue.refetch()} retrying={catalogue.isFetching} />
      </div>
    );
  if (entries.length === 0)
    return (
      <div className="px-4 py-6">
        <p className="text-[13px] font-medium text-fg">No templates available</p>
        <p className="mt-0.5 text-xs text-fg-muted">The catalogue is empty for this team. Use a custom Compose file or Git repository instead.</p>
      </div>
    );
  return <TemplateList entries={entries} filters={filters} onFilters={setFilters} selected={selected} onSelect={onSelect} />;
}

function TemplateList({ entries, filters, onFilters, selected, onSelect }: { entries: TemplateEntry[]; filters: Filters; onFilters: (filters: Filters) => void; selected: string | null; onSelect: (key: string) => void }) {
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) counts.set(entry.template.category, (counts.get(entry.template.category) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b));
  }, [entries]);
  const origins = useMemo(() => [...new Set(entries.map((entry) => entry.origin))], [entries]);
  const query = filters.search.trim().toLowerCase();
  const sorted = useMemo(() => [...entries].sort((a, b) => a.template.name.localeCompare(b.template.name, undefined, { sensitivity: "base" })), [entries]);
  const matches = sorted.filter(
    (entry) =>
      (filters.category === "" || entry.template.category === filters.category) &&
      (filters.origin === "" || entry.origin === filters.origin) &&
      `${entry.template.name} ${entry.template.description} ${entry.template.category} ${entry.template.id}`.toLowerCase().includes(query),
  );
  const filtering = query !== "" || filters.category !== "" || filters.origin !== "";
  const reset = () => onFilters(noFilters);
  const categoryOptions = [{ value: "", label: <CategoryTab name="All" count={entries.length} /> }, ...categories.map(([name, count]) => ({ value: name, label: <CategoryTab name={name} count={count} /> }))];
  return (
    <>
      <div className="hidden px-3 sm:block">
        <ViewSwitcher label="Template category" options={categoryOptions} value={filters.category} onChange={(category) => onFilters({ ...filters, category })} />
      </div>
      <FilterToolbar
        label="Filter templates"
        search={filters.search}
        onSearch={(search) => onFilters({ ...filters, search })}
        searchPlaceholder="Search templates"
        active={filtering}
        onReset={reset}
        summary={filtering ? `${matches.length} of ${entries.length} templates` : `${entries.length} templates`}
      >
        <div className="contents sm:hidden">
          <FilterSelect id="template-category" label="Category" value={filters.category} onChange={(category) => onFilters({ ...filters, category })}>
            <option value="">All categories</option>
            {categories.map(([name]) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </FilterSelect>
        </div>
        {origins.length > 1 && (
          <FilterSelect id="template-origin" label="Origin" value={filters.origin} onChange={(origin) => onFilters({ ...filters, origin })}>
            <option value="">All origins</option>
            {origins.map((item) => (
              <option key={item} value={item}>
                {originLabel({ origin: item })}
              </option>
            ))}
          </FilterSelect>
        )}
      </FilterToolbar>
      {matches.length === 0 ? (
        <NoMatches what="templates" scope="No templates match the search and filters. Try another search or use a custom Compose file." onReset={reset} />
      ) : (
        <ul className="grid lg:grid-cols-2">
          {matches.map((entry) => (
            <li key={entryKey(entry)} className="min-w-0 border-b border-line lg:odd:border-r">
              <TemplateRow entry={entry} selected={selected === entryKey(entry)} onSelect={() => onSelect(entryKey(entry))} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function CategoryTab({ name, count }: { name: string; count: number }) {
  return (
    <>
      {name} <span className="text-fg-subtle tabular-nums">{count}</span>
    </>
  );
}

function TemplateRow({ entry, selected, onSelect }: { entry: TemplateEntry; selected: boolean; onSelect: () => void }) {
  const { template } = entry;
  const access = templateAccess(template);
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className="flex h-full w-full items-start gap-3 px-4 py-2.5 text-left transition-colors hover:bg-raised focus-visible:-outline-offset-2 aria-pressed:bg-info-tint pointer-coarse:min-h-11"
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2.5">
          <span className="text-[13px] font-medium break-words text-fg">{template.name}</span>
          {access && <span className={`text-xs ${access.warn ? "text-warn" : "text-fg-muted"}`}>{access.label}</span>}
        </span>
        <span className="mt-0.5 block text-xs break-words text-fg-muted">{template.description}</span>
        <span className="mt-1 block text-xs text-fg-subtle">
          <MetaList>
            <span key="category">{template.category}</span>
            <span key="origin">{originLabel(entry)}</span>
            {entry.validation.runtime === "started_healthy" && <span key="checked">Runtime checked</span>}
          </MetaList>
        </span>
      </span>
      {selected && <span className="shrink-0 text-xs font-medium text-fg">Selected</span>}
    </button>
  );
}

interface ConfigureProps {
  entry: TemplateEntry | undefined;
  canManage: boolean;
  setup: TemplateSetupValues;
  errors: Record<string, string>;
  onSetup: (setup: TemplateSetupValues) => void;
  onChangeTemplate: () => void;
}

export function TemplateConfigure({ entry, canManage, setup, errors, onSetup, onChangeTemplate }: ConfigureProps) {
  const id = useId();
  const [composeOpen, setComposeOpen] = useState(false);
  const change = (
    <Button variant="ghost" size="sm" onClick={onChangeTemplate}>
      <ArrowLeft aria-hidden className="size-3.5" />
      Change template
    </Button>
  );
  if (!entry) {
    return (
      <div className="space-y-3 p-4">
        <Notice tone="warn" title="This template is no longer in the catalogue">
          Its source was removed or no longer offers it. Choose another template.
        </Notice>
        {change}
      </div>
    );
  }
  const { template } = entry;
  const capabilities = template.capabilities ?? [];
  const web = template.web;
  const images = Object.values(template.images);
  return (
    <div className="grid min-w-0 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:divide-x lg:divide-line">
      <div className="min-w-0 divide-y divide-line">
        <div className="flex flex-wrap items-start gap-3 p-4">
          <div className="min-w-0 flex-1 basis-48">
            <h3 className="text-[13px] font-semibold text-fg">{template.name}</h3>
            <p className="mt-0.5 text-xs text-fg-muted">{template.description}</p>
            <p className="mt-1 font-mono text-xs break-all text-fg-muted">{images.join(", ")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => setComposeOpen(true)}>
              <FileCode2 aria-hidden className="size-3.5" />
              Show Compose
            </Button>
            {change}
            {entry.origin === "team" && canManage && <DeleteTeamTemplate templateId={template.id} name={template.name} onDeleted={onChangeTemplate} />}
          </div>
        </div>
        {web?.route ? (
          <Subsection title="Public route" description={`Cove creates an HTTPS route to ${web.service}:${web.port}${web.url_variable ? ` and sets ${web.url_variable} from this hostname` : ""}. Point the hostname at the chosen node before deploying.`}>
            <Field id={`${id}-hostname`} label="Hostname" error={errors.hostname}>
              <input
                id={`${id}-hostname`}
                className={`${inputClass} font-mono`}
                value={setup.hostname}
                onChange={(event) => onSetup({ ...setup, hostname: event.target.value })}
                placeholder="app.example.com"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                inputMode="url"
                aria-invalid={errors.hostname ? true : undefined}
                aria-describedby={describedBy(`${id}-hostname`, errors.hostname)}
              />
            </Field>
          </Subsection>
        ) : (
          web && (
            <Subsection title="Internal web interface">
              <Notice tone="info" title={`No public route: ${web.service} listens on port ${web.port}`}>
                This tool is not published automatically because it does not protect itself well enough for the internet. Reach it over a private network, or add authenticated access before you
                add a route.
              </Notice>
            </Subsection>
          )
        )}
        <Subsection title="Settings" description={template.variables.length === 0 ? "This template has no settings." : "Values are sent to the server to prepare the configuration. Secrets are encrypted at rest and never shown after saving."}>
          {template.variables.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              {template.variables.map((variable) => (
                <VariableField
                  key={variable.key}
                  id={`${id}-${variable.key}`}
                  variable={variable}
                  value={setup.values[variable.key] ?? ""}
                  error={errors[variable.key]}
                  onChange={(value) => onSetup({ ...setup, values: { ...setup.values, [variable.key]: value } })}
                />
              ))}
            </div>
          )}
        </Subsection>
        {capabilities.length > 0 && (
          <Subsection title="Host access">
            <Notice tone="warn" title="This template gets access to the worker host">
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {capabilities.map((capability) => (
                  <li key={capability}>{capabilityLabel(capability)}</li>
                ))}
              </ul>
              <p className="mt-1.5">A compromised or misconfigured container with this access can affect everything else on the worker. Use a dedicated worker where possible.</p>
            </Notice>
            <label className="flex items-start gap-2.5 text-[13px] text-fg">
              <Checkbox
                checked={setup.acknowledged}
                onChange={(event) => onSetup({ ...setup, acknowledged: event.target.checked })}
                aria-invalid={errors.acknowledge ? true : undefined}
                aria-describedby={errors.acknowledge ? `${id}-acknowledge-error` : undefined}
              />
              <span>I reviewed this host access and want to prepare the template anyway</span>
            </label>
            {errors.acknowledge && (
              <p id={`${id}-acknowledge-error`} className="text-xs text-bad">
                {errors.acknowledge}
              </p>
            )}
          </Subsection>
        )}
      </div>
      <TemplateDetails entry={entry} />
      <Dialog drawer open={composeOpen} title={`${template.name} Compose file`} onClose={() => setComposeOpen(false)}>
        <div className="space-y-3">
          <p>Read-only. Cove fills in generated secrets and the hostname when it prepares the configuration.</p>
          <ComposePreview compose={template.compose} label={`${template.name} Compose file`} />
        </div>
      </Dialog>
    </div>
  );
}

export function DraftError({ error }: { error: unknown }) {
  if (isStatus(error, 409)) {
    return (
      <Notice tone="warn" title="This template changed">
        Its source published a new revision while you were reviewing it. The details have been reloaded; check them and continue again.
      </Notice>
    );
  }
  if (isStatus(error, 404)) {
    return (
      <Notice tone="warn" title="This template was removed">
        Its source no longer offers it. Go back and choose another template.
      </Notice>
    );
  }
  return (
    <Notice tone="error" title="Could not prepare the template">
      {errorMessage(error)}
    </Notice>
  );
}

const typeHints: Partial<Record<TemplateVariable["type"], string>> = {
  integer: "A whole number.",
  hostname: "A lowercase DNS hostname.",
  url: "An HTTPS URL.",
  email: "An email address.",
};

function variableHint(variable: TemplateVariable) {
  if (variable.generated) return "Leave empty and Cove generates a fresh 256-bit secret. To use your own, enter exactly 64 lowercase hexadecimal characters.";
  if (variable.type === "secret") return "Choose a new secret for this resource.";
  return typeHints[variable.type];
}

const inputTypes: Partial<Record<TemplateVariable["type"], string>> = { secret: "password", email: "email", url: "url" };

function VariableField({ id, variable, value, error, onChange }: { id: string; variable: TemplateVariable; value: string; error?: string; onChange: (value: string) => void }) {
  const hint = variableHint(variable);
  const secret = variable.type === "secret";
  const common = { id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy(id, error, hint) };
  const control =
    variable.type === "boolean" ? (
      <Select {...common} className={inputClass} value={value} onChange={(event) => onChange(event.target.value)}>
        {!variable.required && <option value="">Not set</option>}
        <option value="true">true</option>
        <option value="false">false</option>
      </Select>
    ) : (
      <input
        {...common}
        className={`${inputClass} ${variable.type === "string" ? "" : "font-mono"}`}
        type={inputTypes[variable.type] ?? "text"}
        inputMode={variable.type === "integer" ? "numeric" : undefined}
        value={value}
        placeholder={variable.generated ? "Generated when you continue" : undefined}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        data-1p-ignore={secret || undefined}
        data-lpignore={secret ? "true" : undefined}
      />
    );
  return (
    <Field id={id} label={variable.label} optional={!variable.required || variable.generated} hint={hint} error={error}>
      {control}
      <p className="font-mono text-[11px] text-fg-subtle">{variable.key}</p>
    </Field>
  );
}

function ExternalLinkValue({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`${linkClass} inline-flex max-w-full items-center gap-1 break-all`}>
      <span className="min-w-0 break-all">{href}</span>
      <ExternalLink aria-hidden className="size-3 shrink-0" />
    </a>
  );
}

function TemplateDetails({ entry }: { entry: TemplateEntry }) {
  const { template, validation } = entry;
  const warnings = entry.warnings ?? [];
  const storage = template.storage ?? [];
  const fileSecrets = template.file_secrets ?? [];
  const images = Object.entries(template.images).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className="min-w-0 divide-y divide-line border-t border-line lg:border-t-0">
      {warnings.length > 0 && (
        <Subsection title="Warnings">
          <Notice tone="warn">
            <ul className="list-disc space-y-0.5 pl-4">
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </Notice>
        </Subsection>
      )}
      <Subsection title="Validation">
        <Evidence validation={validation} origin={entry.origin} />
      </Subsection>
      <Subsection title="About">
        <DefinitionList
          compact
          items={[
            { term: "Category", value: template.category },
            { term: "Origin", value: <MetaList><span key="o">{originLabel(entry)}</span><span key="r" className="font-mono text-xs" title={entry.revision}>{shortRevision(entry.revision)}</span></MetaList> },
            ...(entry.repository_name
              ? [
                  {
                    term: "Provided by",
                    value: (
                      <span className="block min-w-0 space-y-0.5">
                        <span className="block break-words">{entry.repository_name}</span>
                        {entry.repository_url && <ExternalLinkValue href={entry.repository_url} />}
                      </span>
                    ),
                  },
                ]
              : []),
            { term: "Upstream", value: <ExternalLinkValue href={template.source} /> },
            { term: "Licence", value: <ExternalLinkValue href={template.license} /> },
            { term: "Docs", value: <ExternalLinkValue href={template.docs} /> },
            {
              term: "Starting size",
              value: `${template.minimum.cpus} CPU · ${formatBytes(template.minimum.memory_mb * 1024 * 1024)} memory · ${formatBytes(template.minimum.disk_mb * 1024 * 1024)} disk`,
            },
            { term: "Storage", value: storage.length > 0 ? <span className="font-mono text-xs">{storage.join(", ")}</span> : "No named volumes" },
            ...(fileSecrets.length > 0
              ? [{ term: "File secrets", value: <span className="font-mono text-xs">{fileSecrets.map((file) => `${file.name} ← ${file.variable}`).join(", ")}</span> }]
              : []),
          ]}
        />
        {template.notes && <p className="text-xs leading-relaxed whitespace-pre-line text-fg-muted">{template.notes}</p>}
        {template.backup && (
          <p className="text-xs leading-relaxed text-fg-muted">
            <span className="font-medium text-fg">Backups: </span>
            {template.backup}
          </p>
        )}
      </Subsection>
      <Subsection title="Pinned images">
        <ul className="space-y-1 text-xs">
          {images.map(([service, image]) => (
            <li key={service} className="min-w-0 break-all">
              <span className="text-fg-muted">{service}</span> <span className="font-mono text-fg">{image}</span>
            </li>
          ))}
        </ul>
      </Subsection>
    </div>
  );
}

function Evidence({ validation, origin }: { validation: TemplateEvidence; origin: TemplateEntry["origin"] }) {
  const services = Object.entries(validation.services ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className="space-y-2 text-xs">
      <ul className="space-y-1">
        <li>
          <StatusLabel tone={validation.schema_validated ? "ok" : "warn"} label={validation.schema_validated ? "Compose schema validated" : "Compose schema not validated"} />
        </li>
        <li>
          <StatusLabel tone={validation.compose_config ? "ok" : "neutral"} label={validation.compose_config ? "docker compose config passed" : "docker compose config not run"} />
        </li>
        <li>
          <StatusLabel
            tone={validation.runtime === "started_healthy" ? "ok" : "neutral"}
            label={validation.runtime === "started_healthy" ? "Started healthy in Cove's local check" : "Not started in a runtime check"}
          />
        </li>
      </ul>
      {validation.message && <p className="text-fg-muted">{validation.message}</p>}
      {services.length > 0 && (
        <p className="text-fg-muted">
          {services.map(([service, status]) => (
            <span key={service} className="mr-3 inline-block">
              <span className="font-mono">{service}</span> {status}
            </span>
          ))}
        </p>
      )}
      {validation.checked_at && <p className="text-fg-muted">Checked <AbsoluteTime value={validation.checked_at} /></p>}
      <p className="text-fg-muted">
        {validation.runtime === "started_healthy"
          ? "Recorded on Cove's own test Docker host. It does not guarantee the template runs on your worker; run preflight after creating the resource."
          : origin === "builtin"
            ? "There is no runtime check for this revision. Run preflight on your worker before deploying."
            : "Custom sources are validated against the Compose schema only. Run preflight on your worker before deploying."}
      </p>
    </div>
  );
}

function DeleteTeamTemplate({ templateId, name, onDeleted }: { templateId: string; name: string; onDeleted: () => void }) {
  const team = useCurrentTeam();
  const remove = useDeleteTeamTemplate(team?.id ?? "");
  const [open, setOpen] = useState(false);
  const online = useOnline();
  if (!team) return null;
  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)} disabled={!online}>
        <Trash2 aria-hidden className="size-3.5" />
        Delete template
      </Button>
      <ConfirmDialog
        open={open}
        title={`Delete ${name}?`}
        confirmLabel="Delete template"
        danger
        pending={remove.isPending}
        onCancel={() => {
          remove.reset();
          setOpen(false);
        }}
        onConfirm={() =>
          remove.mutate(templateId, {
            onSuccess: () => {
              setOpen(false);
              onDeleted();
            },
          })
        }
      >
        <p>The template leaves this team's catalogue. Resources already created from it keep their configuration and are not changed.</p>
        {remove.isError && (
          <div className="mt-3">
            <Notice tone="error" title="Could not delete the template">
              {errorMessage(remove.error)}
            </Notice>
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}
