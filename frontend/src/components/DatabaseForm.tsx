import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { databaseEnginesQuery, type DatabaseEngine } from "../api/databases";
import type { DatabaseEngineId } from "../api/types";
import { selectedVersion, variantNames, versionOptions } from "../lib/databases";
import { choiceClass } from "../lib/styles";
import { LoadingRows, QueryError } from "./ui";

function minimumText(engine: DatabaseEngine) {
  const parts: string[] = [];
  if (engine.minimum?.cpus) parts.push(`${engine.minimum.cpus} CPU`);
  if (engine.minimum?.memory_mb) parts.push(`${engine.minimum.memory_mb} MiB memory`);
  if (engine.minimum?.disk_mb) parts.push(`${engine.minimum.disk_mb} MiB disk`);
  return parts.length ? `Needs at least ${new Intl.ListFormat("en", { type: "conjunction" }).format(parts)}.` : "";
}

export function DatabaseConfigure({ engineId, onEngine, version, onVersion, error }: { engineId: DatabaseEngineId | ""; onEngine: (engine: DatabaseEngineId) => void; version: string; onVersion: (version: string) => void; error?: string }) {
  const engines = useQuery(databaseEnginesQuery);
  if (engines.isPending) return <LoadingRows label="Loading database engines" rows={3} />;
  if (engines.isError) {
    return (
      <div className="p-4">
        <QueryError what="the database catalogue" error={engines.error} onRetry={() => void engines.refetch()} retrying={engines.isFetching} />
      </div>
    );
  }
  return (
    <div className="space-y-5 p-4">
      <EngineFields engines={engines.data} engineId={engineId} onEngine={onEngine} version={selectedVersion(engines.data.find((item) => item.engine === engineId), version)} onVersion={onVersion} error={error} />
      <p className="text-xs text-fg-muted">
        Pinned, reviewed configurations. Credentials and storage are generated when you save, and cannot be edited afterwards. The database gets a private hostname and exports DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME and DB_URL for
        bindings. It starts private: applications connect through a private connection, and public TLS access is an explicit later choice on its Database page.
      </p>
    </div>
  );
}

// A version chosen for another engine falls back to the engine's current version.
function EngineFields({ engines, engineId, onEngine, version, onVersion, error }: { engines: DatabaseEngine[]; engineId: string; onEngine: (engine: DatabaseEngineId) => void; version: string; onVersion: (version: string) => void; error?: string }) {
  const id = useId();
  const engine = engines.find((item) => item.engine === engineId);
  const options = engine ? versionOptions(engine) : [];
  const selected = options.find((option) => option.version === version) ?? options[0];
  return (
    <>
      <fieldset aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-engine-error` : undefined}>
        <legend className="mb-1.5 text-[13px] font-medium text-fg">Database engine</legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {engines.map((item) => (
            <label key={item.engine} className={`${choiceClass} items-start`}>
              <input type="radio" name={`${id}-engine`} value={item.engine} checked={engineId === item.engine} onChange={() => onEngine(item.engine)} className="mt-0.5 accent-fg" />
              <span className="min-w-0 font-medium text-fg">
                {item.name}
                <span className="block text-xs font-normal text-fg-muted">
                  {item.version} · port {item.port} · {item.logical_backup ? "logical or volume backups" : "volume backups"}
                </span>
              </span>
            </label>
          ))}
        </div>
        {error && (
          <p id={`${id}-engine-error`} className="mt-1.5 text-xs text-bad">
            {error}
          </p>
        )}
      </fieldset>
      {engine && options.length > 1 && (
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-medium text-fg">Version</legend>
          <div className="grid gap-1.5">
            {options.map((option) => (
              <label key={option.version} className={`${choiceClass} items-start`}>
                <input type="radio" name={`${id}-version`} value={option.version} checked={version === option.version} onChange={() => onVersion(option.version)} className="mt-0.5 accent-fg" />
                <span className="min-w-0">
                  <span className="font-medium text-fg">
                    {option.version}
                    {option.version === engine.version ? " (current)" : ""}
                    {variantNames[option.variant] ? ` · ${variantNames[option.variant]}` : ""}
                  </span>
                  {option.warning && <span className="mt-0.5 block text-xs text-warn">{option.warning}</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {engine && (
        <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-[8rem_minmax(0,1fr)]">
          <dt className="text-fg-muted">Image</dt>
          <dd className="font-mono break-all text-fg">{selected?.image ?? engine.image}</dd>
          <dt className="text-fg-muted">Service</dt>
          <dd className="font-mono text-fg">
            {engine.service}:{engine.port}
          </dd>
          {minimumText(engine) && (
            <>
              <dt className="text-fg-muted">Requirements</dt>
              <dd className="text-fg">{minimumText(engine)}</dd>
            </>
          )}
        </dl>
      )}
    </>
  );
}
