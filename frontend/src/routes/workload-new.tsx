import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Boxes, Database, FileCode2, LayoutTemplate } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { errorMessage, isStatus } from "../api/client";
import { databaseEnginesQuery, useCreateDatabase } from "../api/databases";
import { saveProviderSource, type ProviderSourceInput } from "../api/git-providers";
import { useCreateWorkload } from "../api/mutations";
import { projectsQuery, type Project } from "../api/projects";
import { nodesQuery } from "../api/queries";
import { entryKey, templatesQuery, useTemplateDraft, type ResourceDraft, type TemplateEntry } from "../api/templates";
import type { DatabaseEngineId, FileSecret, Node, Route, WorkloadInput } from "../api/types";
import { DatabaseConfigure } from "../components/DatabaseForm";
import { databaseImage, selectedVersion } from "../lib/databases";
import { DraftError, TemplateChooser, TemplateConfigure } from "../components/TemplateBrowser";
import { Breadcrumbs, Button, DefinitionList, LoadingRows, Notice, PageHeader, QueryError } from "../components/ui";
import { ComposePreview, ReviewGroup, StepHeading, StepIndicator, WizardFooter } from "../components/WizardSteps";
import {
  configuredRoutes,
  configureErrors,
  emptyProvider,
  isLinked,
  nodeRouteCheck,
  providerLink,
  submittedValues,
  validatePlacement,
  type ConfigureErrors,
  type PlacementErrors,
  type PlacementValues,
  type ProviderState,
  type RepositoryAccess,
} from "../lib/resource-creation";
import { CustomConfigureFields, PlacementFields, TemplateTransports, type SetValue } from "../components/WorkloadForm";
import { findPlacement, type Placement } from "../lib/hierarchy";
import { composeSummary, minimumText, type ResourcePath, type WizardStep } from "../lib/new-resource";
import { buttonClass, choiceClass } from "../lib/styles";
import { capabilityLabel, draftRequest, originLabel, templateSetup, type TemplateSetupValues, validateDraft } from "../lib/templates";
import {
  isTransportRoute,
  splitRoutes,
  transportOf,
  transportRows,
  transportSummary,
  transportTargets,
  type TransportRow,
} from "../lib/route-transports";
import { RouteEditor } from "../components/RouteEditor";
import { routeProtocolOf } from "../lib/nodes";
import { formValues, isSSHRepository, routeLimits, routeRows, validateWorkload, type RouteRow, type WorkloadFormValues } from "../lib/workload-form";

const route = getRouteApi("/app/resources/new");

function NewResourceCrumbs({ placement }: { placement: Placement | undefined }) {
  if (!placement) {
    return (
      <Breadcrumbs>
        <Link to="/resources" className="rounded hover:text-fg">
          All resources
        </Link>
        New resource
      </Breadcrumbs>
    );
  }
  return (
    <Breadcrumbs>
      <Link to="/projects" className="rounded hover:text-fg">
        Projects
      </Link>
      <Link to="/projects/$projectId" params={{ projectId: placement.project.id }} className="rounded hover:text-fg">
        {placement.project.name}
      </Link>
      {placement.environment && (
        <Link
          to="/projects/$projectId/environments/$environmentId"
          params={{ projectId: placement.project.id, environmentId: placement.environment.id }}
          className="rounded hover:text-fg"
        >
          {placement.environment.name}
        </Link>
      )}
      New resource
    </Breadcrumbs>
  );
}

function CancelCreation({ placement }: { placement: Placement | undefined }) {
  return placement?.environment ? (
    <Link
      to="/projects/$projectId/environments/$environmentId"
      params={{ projectId: placement.project.id, environmentId: placement.environment.id }}
      className={buttonClass("ghost")}
    >
      Cancel
    </Link>
  ) : (
    <Link to="/resources" className={buttonClass("ghost")}>
      Cancel
    </Link>
  );
}

export function NewWorkloadPage() {
  const search = route.useSearch();
  const nodes = useQuery(nodesQuery);
  const projects = useQuery(projectsQuery);
  const placement = findPlacement(projects.data, search.environment, search.project);

  function wizardContent() {
    if (nodes.isPending || projects.isPending) return <LoadingRows label="Loading nodes and projects" rows={2} />;
    const failed = nodes.isError && !nodes.data ? nodes : projects.isError && !projects.data ? projects : null;
    if (failed) {
      return (
        <div className="px-4 py-5 sm:px-6">
          <QueryError
            what={failed === nodes ? "nodes" : "projects"}
            error={failed.error}
            onRetry={() => void failed.refetch()}
            retrying={failed.isFetching}
          />
        </div>
      );
    }
    const initialPlacement = placement ? `${placement.project.id}:${placement.environment?.id ?? ""}` : "";
    return <NewResourceWizard nodes={nodes.data ?? []} projects={projects.data ?? []} initialPlacement={initialPlacement} />;
  }

  return (
    <>
      <PageHeader
        icon={<Boxes aria-hidden />}
        breadcrumbs={<NewResourceCrumbs placement={placement} />}
        title="New resource"
        description="Saving does not deploy. Deploy from the resource page when ready."
        actions={<CancelCreation placement={placement} />}
      />
      {wizardContent()}
    </>
  );
}

const pathChoices: { value: ResourcePath; label: string; icon: ReactNode }[] = [
  { value: "template", label: "Template", icon: <LayoutTemplate aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" /> },
  { value: "database", label: "Managed database", icon: <Database aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" /> },
  { value: "custom", label: "Custom Compose or Git", icon: <FileCode2 aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" /> },
];

const stepHeadingId = "new-resource-step";
const surfaceClass = "min-w-0 overflow-hidden rounded-lg border border-line bg-surface";

function useResourceWizard(nodes: Node[], initialPlacement: string) {
  const navigate = useNavigate();
  const catalogue = useQuery(templatesQuery);
  const engines = useQuery(databaseEnginesQuery);
  const prepare = useTemplateDraft();
  // The input of the creation in progress; held outside the mutation so routes, typed header values, forward-auth URLs
  // and the source token never become mutation variables.
  const submitted = useRef<WorkloadInput | null>(null);
  const createWorkload = useCreateWorkload(() => {
    if (!submitted.current) throw new Error("No resource to create.");
    return submitted.current;
  });
  const createDatabase = useCreateDatabase();

  const [step, setStep] = useState<WizardStep>(0);
  const [path, setPath] = useState<ResourcePath>("template");
  const [chooseError, setChooseError] = useState<string | null>(null);

  const [templateKey, setTemplateKey] = useState<string | null>(null);
  const [setup, setSetup] = useState<TemplateSetupValues | null>(null);
  const [setupErrors, setSetupErrors] = useState<Record<string, string>>({});
  // Prepared by the server from the template; holds generated secrets, so it lives only in this state.
  const [draft, setDraft] = useState<ResourceDraft | null>(null);
  const [templateRoutes, setTemplateRoutes] = useState<RouteRow[]>([]);
  // TCP and UDP routes from the template; removable on Place when the chosen node cannot serve them.
  const [transports, setTransports] = useState<TransportRow[]>([]);

  const [custom, setCustom] = useState<WorkloadFormValues>(() => formValues(undefined));
  const [customRoutes, setCustomRoutes] = useState<RouteRow[]>([]);
  const [customErrors, setCustomErrors] = useState<ConfigureErrors>({});
  const [customRouteErrors, setCustomRouteErrors] = useState<Record<string, string>>({});
  const [access, setAccess] = useState<RepositoryAccess>("url");
  const [provider, setProvider] = useState<ProviderState>(emptyProvider);

  const [engineId, setEngineId] = useState<DatabaseEngineId | "">("");
  const [version, setVersion] = useState("");
  const [engineError, setEngineError] = useState<string | undefined>();

  const [place, setPlace] = useState<PlacementValues>({ name: "", placement: initialPlacement, nodeId: "" });
  const [placeErrors, setPlaceErrors] = useState<PlacementErrors>({});
  const [nodeRouteErrors, setNodeRouteErrors] = useState<Record<string, string>>({});
  const [createError, setCreateError] = useState<string | null>(null);
  // The resource exists once created, so a failed provider connection is reported instead of resubmitting.
  const [linking, setLinking] = useState(false);
  const [unlinked, setUnlinked] = useState<{ id: string; message: string } | null>(null);

  const entry = catalogue.data?.templates.find((item) => entryKey(item) === templateKey);
  const engine = engines.data?.find((item) => item.engine === engineId);
  const creating = createWorkload.isPending || createDatabase.isPending || linking;
  const chosenNode = nodes.find((item) => item.id === place.nodeId);

  function goTo(next: WizardStep) {
    createWorkload.reset();
    createDatabase.reset();
    setCreateError(null);
    setStep(next);
    // Moving focus to the new step's heading also scrolls it into view.
    requestAnimationFrame(() => document.getElementById(stepHeadingId)?.focus());
  }

  function focusInvalid(form: HTMLFormElement) {
    requestAnimationFrame(() => form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
  }

  function chooseTemplate(key: string) {
    if (key === templateKey) return;
    const chosen = catalogue.data?.templates.find((item) => entryKey(item) === key);
    setTemplateKey(key);
    setSetup(chosen ? templateSetup(chosen.template) : null);
    setSetupErrors({});
    setDraft(null);
    setTemplateRoutes([]);
    setTransports([]);
    prepare.reset();
    setChooseError(null);
  }

  function updateSetup(next: TemplateSetupValues) {
    setSetup(next);
    setDraft(null);
  }

  function chooseAccess(next: RepositoryAccess) {
    setAccess(next);
    setProvider(emptyProvider);
    setCustom((current) => ({ ...current, repository: "", branch: next === "url" ? "main" : "", token: "", sshHostKey: "" }));
  }

  const setCustomValue: SetValue = (key, value) => setCustom((current) => ({ ...current, [key]: value }));

  function httpRows(): RouteRow[] {
    if (path === "template") return templateRoutes;
    if (path === "custom" && custom.kind === "service") return customRoutes;
    return [];
  }

  function routesForReview(): Route[] {
    if (path === "template") return [...configuredRoutes(templateRoutes), ...transports.map(transportOf)];
    return configuredRoutes(httpRows());
  }

  function removeTransport(key: string) {
    setTransports((current) => current.filter((row) => row.id !== key));
    setNodeRouteErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([name]) => name !== "transports" && name !== key && !name.startsWith(`${key}.`))),
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (step === 0) {
      if (path === "template" && !entry) {
        setChooseError("Choose a template to continue.");
        return;
      }
      goTo(1);
      return;
    }
    if (step === 1) {
      if (path === "template") {
        if (!entry || !setup) return;
        const problems = validateDraft(entry, setup.values, setup.hostname, setup.acknowledged);
        setSetupErrors(problems);
        if (Object.keys(problems).length > 0) return focusInvalid(form);
        if (draft) return goTo(2);
        prepare.mutate(draftRequest(entry, setup.values, setup.hostname, setup.acknowledged), {
          onSuccess: (result) => {
            setDraft(result);
            setTemplateRoutes(routeRows(splitRoutes(result.routes).http));
            setTransports(transportRows(result.routes));
            setPlace((current) => (current.name === "" ? { ...current, name: result.name } : current));
            goTo(2);
          },
        });
        return;
      }
      if (path === "database") {
        if (!engine) {
          setEngineError("Select an engine.");
          return focusInvalid(form);
        }
        setEngineError(undefined);
        return goTo(2);
      }
      const checked = configureErrors(custom, customRoutes, access, provider);
      setCustomErrors(checked.errors);
      setCustomRouteErrors(checked.routeErrors);
      if (Object.keys(checked.errors).length > 0 || Object.keys(checked.routeErrors).length > 0) return focusInvalid(form);
      return goTo(2);
    }
    if (step === 2) {
      const problems = validatePlacement(place);
      setPlaceErrors(problems);
      if (Object.keys(problems).length > 0) return focusInvalid(form);
      const checked = path === "database" ? { errors: {} } : nodeRouteCheck(httpRows(), path === "template" ? transports : [], chosenNode);
      setNodeRouteErrors(checked.errors);
      if (path === "custom") setCustomRouteErrors(checked.errors);
      if (Object.keys(checked.errors).length > 0) return;
      return goTo(3);
    }
    create();
  }

  function create() {
    const [projectId = "", environmentId = ""] = place.placement.split(":");
    if (path === "database") {
      if (!engine) return goTo(1);
      createDatabase.mutate(
        {
          name: place.name.trim(),
          node_id: place.nodeId,
          project_id: projectId,
          ...(environmentId ? { environment_id: environmentId } : {}),
          kind: "database",
          database: { engine: engine.engine, version: selectedVersion(engine, version), template_revision: engine.template_revision },
        },
        {
          onSuccess: ({ id }) => void navigate({ to: "/resources/$resourceId", params: { resourceId: id } }),
          onError: (error) => {
            // The pinned catalogue changed since it was loaded; reload it so the person reviews the current versions.
            if (isStatus(error, 409)) void engines.refetch();
            setCreateError(`${errorMessage(error)}${isStatus(error, 409) ? " The engine list has been reloaded; review the selection." : ""}`);
          },
        },
      );
      return;
    }
    if (path === "template" && !draft) return goTo(1);
    const values = submittedValues(
      { ...(path === "template" ? formValues(undefined, draft ?? undefined) : custom), name: place.name, nodeId: place.nodeId },
      path === "custom" ? access : "url",
    );
    const result = validateWorkload(values, "create");
    const checkedRoutes = values.kind === "job" ? { routes: [] } : nodeRouteCheck(httpRows(), path === "template" ? transports : [], chosenNode);
    if (!result.input || !checkedRoutes.routes) {
      setCreateError(result.errors.form ?? "Part of the configuration is not valid. Go back to Configure and check the highlighted fields.");
      return;
    }
    const input: WorkloadInput = { ...result.input, routes: checkedRoutes.routes, project_id: projectId, environment_id: environmentId };
    const fileSecrets = path === "template" ? (draft?.file_secrets ?? []) : [];
    if (fileSecrets.length > 0) input.file_secrets = fileSecrets;
    const linked = path === "custom" ? providerLink(custom, access, provider) : undefined;
    const link: ProviderSourceInput | undefined =
      linked && input.source
        ? {
            ...linked,
            branch: input.source.branch,
            compose_path: input.source.compose_path,
            ...(input.source.inline_compose ? { inline_compose: true } : {}),
          }
        : undefined;
    submitted.current = input;
    createWorkload.mutate(undefined, {
      onSuccess: ({ id }) => void finish(id, link),
      onError: (error) => setCreateError(errorMessage(error)),
      onSettled: () => {
        submitted.current = null;
      },
    });
  }

  async function finish(id: string, link: ProviderSourceInput | undefined) {
    if (link) {
      setLinking(true);
      try {
        await saveProviderSource(id, link);
      } catch (error) {
        setUnlinked({ id, message: errorMessage(error) });
        return;
      } finally {
        setLinking(false);
      }
    }
    void navigate({ to: "/resources/$resourceId", params: { resourceId: id } });
  }

  return {
    step,
    path,
    setPath,
    chooseError,
    setChooseError,
    templateKey,
    chooseTemplate,
    catalogue,
    engines,
    entry,
    setup,
    setupErrors,
    updateSetup,
    draft,
    prepare,
    custom,
    customErrors,
    setCustomValue,
    customRoutes,
    customRouteErrors,
    setCustomRoutes,
    access,
    chooseAccess,
    provider,
    setProvider,
    engineId,
    setEngineId,
    engineError,
    setEngineError,
    version,
    setVersion,
    engine,
    place,
    placeErrors,
    setPlace,
    nodeRouteErrors,
    chosenNode,
    transports,
    removeTransport,
    templateRoutes,
    setTemplateRoutes,
    creating,
    createError,
    unlinked,
    goTo,
    submit,
    routes: routesForReview(),
  };
}

function CreationFooter({
  step,
  path,
  entry,
  creating,
  preparing,
  goTo,
}: Pick<ReturnType<typeof useResourceWizard>, "step" | "path" | "entry" | "creating" | "goTo"> & { preparing: boolean }) {
  const back =
    step === 0 ? null : (
      <Button variant="ghost" disabled={creating || preparing} onClick={() => goTo((step - 1) as WizardStep)}>
        <ArrowLeft aria-hidden className="size-3.5" />
        Back
      </Button>
    );
  const primaryLabel = step === 3 ? "Create resource" : "Continue";
  const primary = (
    <Button type="submit" variant="primary" pending={step === 3 ? creating : step === 1 && preparing}>
      {primaryLabel}
      {step < 3 && <ArrowRight aria-hidden className="size-3.5" />}
    </Button>
  );
  const status =
    step === 0
      ? path === "template"
        ? entry
          ? `${entry.template.name} · ${entry.template.category}`
          : "No template chosen"
        : pathChoices.find((item) => item.value === path)?.label
      : "Saving does not deploy.";

  return <WizardFooter step={step} back={back} status={status} primary={primary} />;
}

type ResourceWizard = ReturnType<typeof useResourceWizard>;

function ChooseResource({ wizard }: { wizard: ResourceWizard }) {
  const { path, setPath, chooseError, setChooseError, templateKey, chooseTemplate, catalogue, engines } = wizard;
  return (
    <>
      <StepHeading id={stepHeadingId} title="What do you want to create?" description="You can go back and change this until you save." />
      <fieldset className="grid gap-1.5 md:grid-cols-3">
        <legend className="sr-only">Resource type</legend>
        {pathChoices.map((choice) => (
          <label key={choice.value} htmlFor={`resource-path-${choice.value}`} className={`${choiceClass} items-start py-2.5`}>
            <input
              type="radio"
              id={`resource-path-${choice.value}`}
              name="resource-path"
              value={choice.value}
              checked={path === choice.value}
              onChange={() => {
                setPath(choice.value);
                setChooseError(null);
              }}
              className="mt-0.5 accent-fg"
            />
            {choice.icon}
            <span className="min-w-0 font-medium text-fg">
              {choice.label}
              <span className="mt-0.5 block text-xs font-normal text-fg-muted">
                {pathDescription(
                  choice.value,
                  catalogue.data?.templates,
                  engines.data?.map((item) => item.name),
                )}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {path === "template" && (
        <section aria-labelledby="choose-template" className="space-y-2">
          <h3 id="choose-template" className="text-[13px] font-semibold text-fg">
            Choose a template
          </h3>
          {chooseError && (
            <p role="alert" className="text-xs text-bad">
              {chooseError}
            </p>
          )}
          <div className={surfaceClass}>
            <TemplateChooser selected={templateKey} onSelect={chooseTemplate} />
          </div>
        </section>
      )}
    </>
  );
}

function ConfigureResource({ wizard }: { wizard: ResourceWizard }) {
  const {
    path,
    catalogue,
    entry,
    setup,
    setupErrors,
    updateSetup,
    prepare,
    custom,
    customErrors,
    setCustomValue,
    customRoutes,
    customRouteErrors,
    setCustomRoutes,
    access,
    chooseAccess,
    provider,
    setProvider,
    engineId,
    setEngineId,
    engineError,
    setEngineError,
    version,
    setVersion,
    goTo,
  } = wizard;
  return (
    <>
      {path === "template" && (
        <>
          <StepHeading
            id={stepHeadingId}
            title={entry ? `Configure ${entry.template.name}` : "Configure"}
            description="Cove prepares secrets, routes and storage from these settings. Nothing is created until you save."
          />
          <fieldset disabled={prepare.isPending} className={surfaceClass}>
            <legend className="sr-only">Template settings</legend>
            {setup && (
              <TemplateConfigure
                entry={entry}
                canManage={catalogue.data?.can_manage_team ?? false}
                setup={setup}
                errors={setupErrors}
                onSetup={updateSetup}
                onChangeTemplate={() => goTo(0)}
              />
            )}
          </fieldset>
          {prepare.isError && <DraftError error={prepare.error} />}
        </>
      )}
      {path === "database" && (
        <>
          <StepHeading
            id={stepHeadingId}
            title="Choose a database engine"
            description="Pinned, reviewed configurations with generated credentials and storage."
          />
          <div className={`${surfaceClass} max-w-3xl`}>
            <DatabaseConfigure
              engineId={engineId}
              onEngine={(value) => {
                setEngineId(value);
                setEngineError(undefined);
              }}
              version={version}
              onVersion={setVersion}
              error={engineError}
            />
          </div>
        </>
      )}
      {path === "custom" && (
        <>
          <StepHeading
            id={stepHeadingId}
            title="Configure the Compose source"
            description="Paste a Compose file, or deploy a branch from a Git repository. Runs as a service or a job."
          />
          <div className={`${surfaceClass} max-w-4xl`}>
            <CustomConfigureFields
              values={custom}
              errors={customErrors}
              set={setCustomValue}
              routes={customRoutes}
              routeErrors={customRouteErrors}
              onRoutes={setCustomRoutes}
              access={access}
              onAccess={chooseAccess}
              provider={provider}
              onProvider={setProvider}
            />
          </div>
        </>
      )}
    </>
  );
}

function PlaceResource({
  wizard,
  nodes,
  projects,
  requirement,
}: {
  wizard: ResourceWizard;
  nodes: Node[];
  projects: Project[];
  requirement: string;
}) {
  const { path, place, placeErrors, setPlace, nodeRouteErrors, chosenNode, transports, removeTransport, templateRoutes, setTemplateRoutes, routes } =
    wizard;
  const hosts = routes.filter((item) => !isTransportRoute(item)).map((item) => item.domain);
  const routeIssues = [
    ...new Set(
      Object.entries(nodeRouteErrors)
        .filter(([key]) => key !== "transports" && !transports.some((row) => key === row.id || key.startsWith(`${row.id}.`)))
        .map(([, message]) => message),
    ),
  ];

  return (
    <>
      <StepHeading id={stepHeadingId} title="Place the resource" description="Where the resource is listed and which node runs it." />
      <div className={`${surfaceClass} max-w-3xl`}>
        <PlacementFields
          values={place}
          errors={placeErrors}
          onChange={setPlace}
          nodes={nodes}
          projects={projects}
          requirement={requirement}
          hosts={hosts}
        >
          {(routeIssues.length > 0 || (path === "template" && transports.length > 0)) && (
            <>
              {routeIssues.length > 0 && (
                <Notice tone="error" title={`Routes the worker on ${chosenNode?.name ?? "this node"} cannot serve`}>
                  <ul className="space-y-0.5">
                    {routeIssues.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                  {path === "custom" ? " Change them on Configure, or choose another node." : " Edit the routes below or choose another node."}
                </Notice>
              )}
              {path === "template" && transports.length > 0 && (
                <TemplateTransports rows={transports} errors={nodeRouteErrors} onRemove={removeTransport} />
              )}
            </>
          )}
          {path === "template" && (
            <details className="border-t border-line pt-3" open={routeIssues.length > 0 || undefined}>
              <summary className="cursor-pointer text-sm font-medium">HTTP routes ({templateRoutes.length})</summary>
              <div className="mt-3">
                <RouteEditor
                  routes={templateRoutes}
                  errors={nodeRouteErrors}
                  policies={chosenNode ? Boolean(chosenNode.capabilities?.route_policies) : undefined}
                  extensions={chosenNode ? (chosenNode.capabilities?.route_protocol ?? 0) >= 2 : undefined}
                  routeProtocol={routeProtocolOf(chosenNode)}
                  capacity={routeLimits.routes - transports.length}
                  onChange={setTemplateRoutes}
                />
              </div>
            </details>
          )}
        </PlacementFields>
      </div>
    </>
  );
}

function ReviewResource({
  wizard,
  nodes,
  projects,
  requirement,
}: {
  wizard: ResourceWizard;
  nodes: Node[];
  projects: Project[];
  requirement: string;
}) {
  const { path, entry, setup, draft, custom, access, provider, version, engine, place, goTo, routes } = wizard;
  return (
    <Review
      path={path}
      entry={entry}
      setup={setup}
      draft={draft}
      custom={custom}
      access={access}
      provider={provider}
      routes={routes}
      engineName={engine?.name}
      engineVersion={engine ? selectedVersion(engine, version) : ""}
      engineImage={engine ? databaseImage(engine, selectedVersion(engine, version)) : ""}
      place={place}
      nodes={nodes}
      projects={projects}
      requirement={requirement}
      onEdit={goTo}
    />
  );
}

function NewResourceWizard({ nodes, projects, initialPlacement }: { nodes: Node[]; projects: Project[]; initialPlacement: string }) {
  const wizard = useResourceWizard(nodes, initialPlacement);
  const { step, path, entry, engine, creating, createError, unlinked, goTo, submit, prepare } = wizard;
  const requirement = path === "template" ? minimumText(entry?.template.minimum) : path === "database" ? minimumText(engine?.minimum) : "";

  if (unlinked) {
    return (
      <div className="max-w-3xl px-4 py-5 sm:px-6">
        <Notice
          tone="warn"
          title="Resource created, but the Git provider was not connected"
          action={
            <Link to="/resources/$resourceId/source" params={{ resourceId: unlinked.id }} className={buttonClass("secondary")}>
              Open Source settings
            </Link>
          }
        >
          {unlinked.message} Connect the repository again from the resource's Source page.
        </Notice>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0">
      <StepIndicator step={step} onStep={goTo} />
      <div className="space-y-4 px-4 pt-5 sm:px-6">
        {step === 0 && <ChooseResource wizard={wizard} />}
        {step === 1 && <ConfigureResource wizard={wizard} />}
        {step === 2 && <PlaceResource wizard={wizard} nodes={nodes} projects={projects} requirement={requirement} />}
        {step === 3 && <ReviewResource wizard={wizard} nodes={nodes} projects={projects} requirement={requirement} />}
        {step === 3 && createError && (
          <div className="max-w-3xl">
            <Notice tone="error" title="Could not create the resource">
              {createError}
            </Notice>
          </div>
        )}
      </div>
      <CreationFooter step={step} path={path} entry={entry} creating={creating} preparing={prepare.isPending} goTo={goTo} />
    </form>
  );
}

const engineList = new Intl.ListFormat("en", { type: "disjunction" });

function pathDescription(path: ResourcePath, templates: TemplateEntry[] | undefined, engines: string[] | undefined) {
  if (path === "template") {
    return templates
      ? `Start from one of ${templates.length} reviewed Compose configurations. Cove prepares secrets, routes and storage.`
      : "Start from a reviewed Compose configuration. Cove prepares secrets, routes and storage.";
  }
  if (path === "database") {
    const names = engines && engines.length > 0 ? engineList.format(engines) : "A pinned database engine";
    return `${names}. Credentials and storage are generated when you save.`;
  }
  return "Paste a Compose file, or deploy a branch from a Git repository. Runs as a service or a job.";
}

interface ReviewProps {
  path: ResourcePath;
  entry: TemplateEntry | undefined;
  setup: TemplateSetupValues | null;
  draft: ResourceDraft | null;
  custom: WorkloadFormValues;
  access: RepositoryAccess;
  provider: ProviderState;
  routes: Route[];
  engineName: string | undefined;
  engineVersion: string;
  engineImage: string;
  place: PlacementValues;
  nodes: Node[];
  projects: Project[];
  requirement: string;
  onEdit: (step: WizardStep) => void;
}

function placementLabel(projects: Project[], value: string) {
  const [projectId, environmentId] = value.split(":");
  const project = projects.find((item) => item.id === projectId);
  if (!project) return "Not chosen";
  const environment = project.environments.find((item) => item.id === environmentId);
  return `${project.name} / ${environment ? environment.name : "Project resources"}`;
}

function reviewConfiguration({ path, entry, setup, draft, custom, access, provider, routes, engineName, engineVersion, engineImage }: ReviewProps) {
  const template = entry?.template;
  const compose =
    path === "template"
      ? (draft?.compose ?? "")
      : path === "custom" && (custom.sourceKind === "compose" || custom.inlineCompose)
        ? custom.compose
        : "";
  const environmentKeys = Object.keys(
    path === "template" ? (draft?.environment ?? {}) : Object.fromEntries((custom.environment ?? []).map((row) => [row.key, row.value])),
  );

  const chooseItems =
    path === "template" && template && entry
      ? [
          { term: "Template", value: `${template.name} · ${originLabel(entry)}` },
          { term: "Pinned images", value: <span className="font-mono text-xs break-all">{Object.values(template.images).join(", ")}</span> },
          ...((template.storage ?? []).length > 0
            ? [{ term: "Storage", value: <span className="font-mono text-xs">{(template.storage ?? []).join(", ")}</span> }]
            : []),
        ]
      : [{ term: "Resource", value: path === "database" ? "Managed database" : "Custom Compose or Git" }];

  let configureItems: { term: string; value: ReactNode }[];
  if (path === "template" && template && setup) {
    configureItems = [
      ...(template.web?.route
        ? [{ term: "Hostname", value: <span className="font-mono break-all">{setup.hostname.trim().toLowerCase()}</span> }]
        : []),
      ...template.variables.map((variable) => {
        const value = setup.values[variable.key] ?? "";
        const secret = variable.generated || variable.type === "secret";
        return {
          term: variable.label,
          value: secret ? (
            value === "" && variable.generated ? (
              "Generated, hidden"
            ) : (
              "Set, hidden"
            )
          ) : value === "" ? (
            "Not set"
          ) : (
            <span className="break-all">{value}</span>
          ),
        };
      }),
    ];
    if (configureItems.length === 0) configureItems = [{ term: "Settings", value: "No settings" }];
  } else if (path === "database") {
    configureItems = [
      { term: "Engine", value: engineName ?? "Not chosen" },
      { term: "Version", value: engineVersion },
      { term: "Image", value: <span className="font-mono text-xs break-all">{engineImage}</span> },
    ];
  } else {
    configureItems = [
      { term: "Type", value: custom.kind === "job" ? `Job · ${custom.jobService}` : "Service" },
      custom.sourceKind === "git"
        ? {
            term: "Repository",
            value: (
              <span className="font-mono text-xs break-all">{`${custom.repository} · ${custom.branch}${custom.inlineCompose ? "" : ` · ${custom.composePath}`}`}</span>
            ),
          }
        : { term: "Compose file", value: composeSummary(custom.compose) },
      ...(custom.sourceKind === "git" ? [{ term: "Repository access", value: accessText(custom, access, provider) }] : []),
      ...(custom.sourceKind === "git" && custom.inlineCompose
        ? [{ term: "Compose file", value: `${composeSummary(custom.compose)}, managed in Cove` }]
        : []),
      { term: "Routes", value: routes.length > 0 ? <RouteList routes={routes} /> : "None" },
      { term: "Environment", value: environmentKeys.length > 0 ? <KeyList keys={environmentKeys} /> : "None" },
    ];
  }

  const supplied =
    path === "template" && template
      ? [
          ...template.variables
            .filter((variable) => variable.generated && (setup?.values[variable.key] ?? "") === "")
            .map((variable) => ({ key: variable.key, value: "Generated, hidden" })),
          ...(template.web?.route && template.web.url_variable
            ? [{ key: template.web.url_variable, value: `From ${setup?.hostname.trim().toLowerCase() ?? "the hostname"}` }]
            : []),
        ]
      : [];

  return { compose, environmentKeys, chooseItems, configureItems, supplied };
}

function deploymentChecklist({ path, routes, custom, access, requirement, entry }: ReviewProps, node?: Node) {
  const template = entry?.template;
  const nodeName = node?.name ?? "the chosen node";
  const checklist: { title: string; detail: ReactNode }[] = [];
  const httpRoutes = routes.filter((item) => !isTransportRoute(item));
  for (const host of httpRoutes.map((item) => item.domain))
    checklist.push({ title: `Point ${host} at ${nodeName}`, detail: "The worker serves HTTPS directly." });
  if (httpRoutes.length > 0)
    checklist.push({
      title: "Keep ports 80 and 443 available",
      detail: "Deployment provisions a managed Traefik proxy. Existing services on those ports are not replaced.",
    });
  if (routes.length > httpRoutes.length)
    checklist.push({ title: "Check TCP and UDP listeners", detail: "Change their listeners and visibility on the resource's Domains page." });
  if (path === "custom" && custom.sourceKind === "git" && access === "url" && isSSHRepository(custom.repository)) {
    checklist.push({
      title: "Add the deploy key",
      detail: "Create the SSH deploy key on the resource's Source page and add its public key to the repository.",
    });
  }
  if (requirement) checklist.push({ title: "Room for the starting size", detail: requirement });
  if (path === "template" && template && (template.capabilities ?? []).length > 0) {
    checklist.push({ title: "Host access acknowledged", detail: (template.capabilities ?? []).map(capabilityLabel).join(", ") });
  }
  if (path === "database")
    checklist.push({
      title: "Starts private",
      detail: "Applications connect through a private connection. Public TLS access is a later choice on its Database page.",
    });
  checklist.push({ title: "Run preflight", detail: `Check the configuration on ${nodeName} from the resource page before the first deploy.` });
  if (path === "template" && template?.notes)
    checklist.push({ title: "Template notes", detail: <span className="whitespace-pre-line">{template.notes}</span> });

  return checklist;
}

function PreparedConfiguration({ draft, routes, environmentKeys }: { draft: ResourceDraft; routes: Route[]; environmentKeys: string[] }) {
  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-[13px] font-semibold text-fg">Prepared configuration</h3>
        <span className="text-xs text-fg-subtle">Editable after saving</span>
      </div>
      <DefinitionList
        compact
        items={[
          { term: "Compose file", value: composeSummary(draft.compose) },
          { term: "Routes", value: routes.length > 0 ? <RouteList routes={routes} /> : "None" },
          { term: "Environment", value: environmentKeys.length > 0 ? <KeyList keys={environmentKeys} /> : "None" },
          ...((draft.file_secrets ?? []).length > 0
            ? [{ term: "Mounted as files", value: <FileSecretList files={draft.file_secrets ?? []} /> }]
            : []),
        ]}
      />
    </div>
  );
}

function Review(props: ReviewProps) {
  const { path, draft, place, nodes, projects, routes, onEdit } = props;
  const [showCompose, setShowCompose] = useState(false);
  const node = nodes.find((item) => item.id === place.nodeId);
  const { compose, environmentKeys, chooseItems, configureItems, supplied } = reviewConfiguration(props);
  const checklist = deploymentChecklist(props, node);
  const placeItems = [
    { term: "Name", value: <span className="break-words">{place.name.trim()}</span> },
    { term: "Project and environment", value: placementLabel(projects, place.placement) },
    { term: "Node", value: node?.name ?? "Not chosen" },
  ];

  return (
    <>
      <StepHeading
        id={stepHeadingId}
        title="Review and save"
        description="Check what Cove will create. Nothing is deployed until you deploy from the resource page."
        actions={
          compose && (
            <Button size="sm" aria-expanded={showCompose} aria-controls="review-aside" onClick={() => setShowCompose((value) => !value)}>
              <FileCode2 aria-hidden className="size-3.5" />
              {showCompose ? "Hide Compose" : "Show Compose"}
            </Button>
          )
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className={`${surfaceClass} divide-y divide-line`}>
          <ReviewGroup title={path === "template" ? "Template" : "Resource"} step={0} onEdit={onEdit} items={chooseItems} />
          <ReviewGroup title="Configure" step={1} onEdit={onEdit} items={configureItems} />
          <ReviewGroup title="Place" step={2} onEdit={onEdit} items={placeItems} />
          {path === "template" && draft && <PreparedConfiguration draft={draft} routes={routes} environmentKeys={environmentKeys} />}
        </div>
        <aside id="review-aside" aria-label={showCompose ? "Compose preview" : "Before the first deploy"} className={`${surfaceClass} space-y-3 p-4`}>
          {showCompose && compose ? (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-fg">Compose preview</h3>
                <span className="text-xs text-fg-subtle">Read-only</span>
              </div>
              <ComposePreview compose={compose} label="Compose file" />
              {supplied.length > 0 && (
                <div>
                  <h4 className="text-xs font-medium text-fg-muted">Values supplied by Cove</h4>
                  <dl className="mt-1.5 divide-y divide-line text-xs">
                    {supplied.map((item) => (
                      <div key={item.key} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-1.5">
                        <dt className="font-mono text-fg">{item.key}</dt>
                        <dd className="break-all text-fg-muted">{item.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </>
          ) : (
            <>
              <div>
                <h3 className="text-[13px] font-semibold text-fg">Before the first deploy</h3>
                <p className="mt-0.5 text-xs text-fg-muted">Not required to save.</p>
              </div>
              <ul className="divide-y divide-line">
                {checklist.map((item) => (
                  <li key={item.title} className="py-2 first:pt-0 last:pb-0">
                    <p className="text-[13px] break-words text-fg">{item.title}</p>
                    <p className="mt-0.5 text-xs text-fg-muted">{item.detail}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      </div>
    </>
  );
}

function accessText(values: WorkloadFormValues, access: RepositoryAccess, provider: ProviderState) {
  if (isLinked(values, access)) {
    const parts = ["Git provider connection, saved after the resource"];
    parts.push(provider.automatic ? "deploys pushes automatically" : "deploys manually");
    if (provider.reporting) parts.push("reports deployments");
    return parts.join(" · ");
  }
  if (isSSHRepository(values.repository)) return "SSH deploy key, created on the Source page after saving";
  return values.token !== "" ? "Access token, stored encrypted" : "No access token";
}

function RouteList({ routes }: { routes: Route[] }) {
  return (
    <ul className="space-y-0.5">
      {routes.map((item) =>
        isTransportRoute(item) ? (
          <li key={`${item.protocol}-${item.policy?.listener ?? transportTargets(item)}`} className="text-xs break-all">
            {transportSummary(item)} <span className="font-mono">{transportTargets(item)}</span>
          </li>
        ) : (
          <li key={`${item.domain}${item.policy?.path_prefix ?? ""}`} className="font-mono text-xs break-all">
            {item.domain}
            {item.policy?.path_prefix ?? ""} → {item.service}:{item.port}
          </li>
        ),
      )}
    </ul>
  );
}

function FileSecretList({ files }: { files: FileSecret[] }) {
  return (
    <ul className="space-y-0.5 text-xs">
      {files.map((file) => (
        <li key={file.name} className="break-all">
          <span className="font-mono">{file.variable}</span> → <span className="font-mono">{file.name}</span>
          {file.services.length > 0 && ` in ${file.services.join(", ")}`}
        </li>
      ))}
    </ul>
  );
}

function KeyList({ keys }: { keys: string[] }) {
  return (
    <span>
      <span className="font-mono text-xs break-all">{keys.join(" · ")}</span>
      <span className="text-xs text-fg-muted">, values hidden</span>
    </span>
  );
}
