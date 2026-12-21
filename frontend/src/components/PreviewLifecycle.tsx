import { Check, X } from "lucide-react";
import type { EnvironmentPreview, PreviewStage } from "../api/previews";
import { stageLabels } from "../lib/previews";

const steps: { stage: PreviewStage; label: string }[] = [
  { stage: "approval", label: "Approval" },
  { stage: "plan", label: "Pin revisions" },
  { stage: "data", label: "Copy data" },
  { stage: "connect", label: "Connect" },
  { stage: "deploy", label: "Deploy" },
  { stage: "publish", label: "Publish routes" },
  { stage: "ready", label: "Running" },
];

type StepState = "done" | "current" | "failed" | "upcoming";

export function lifecycleSteps(preview: Pick<EnvironmentPreview, "state" | "stage">): { stage: PreviewStage; label: string; state: StepState }[] {
  const reached = preview.state === "ready" || preview.state === "deleting" ? steps.length - 1 : Math.max(0, steps.findIndex((step) => step.stage === preview.stage));
  return steps.map((step, index) => {
    let state: StepState = index < reached ? "done" : index === reached ? "current" : "upcoming";
    if (index === reached && preview.state === "failed") state = "failed";
    if (index === reached && (preview.state === "ready" || preview.state === "deleting")) state = "done";
    return { ...step, state };
  });
}

const markClasses: Record<StepState, string> = {
  done: "border-ok bg-ok text-canvas",
  current: "border-info bg-info-tint text-info",
  failed: "border-bad bg-bad text-canvas",
  upcoming: "border-line-strong bg-panel text-fg-subtle",
};

const stateWords: Record<StepState, string> = { done: "done", current: "in progress", failed: "failed", upcoming: "not started" };

// The seven stages a preview goes through. compact is the row indicator: marks only, with the
// current stage named for screen readers.
export function PreviewLifecycle({ preview, compact = false }: { preview: Pick<EnvironmentPreview, "state" | "stage">; compact?: boolean }) {
  const stepsWithState = lifecycleSteps(preview);
  const current = stepsWithState.findIndex((step) => step.state === "current" || step.state === "failed");
  if (compact) {
    const summary = current === -1 ? `All ${steps.length} stages done` : `Stage ${current + 1} of ${steps.length}: ${stageLabels[stepsWithState[current]!.stage]}${stepsWithState[current]!.state === "failed" ? ", failed" : ""}`;
    return (
      <span role="img" aria-label={summary} title={summary} className="inline-flex items-center gap-0.5">
        {stepsWithState.map((step) => (
          <span key={step.stage} className={`h-1.5 w-3 rounded-sm border ${step.state === "done" ? "border-ok bg-ok" : step.state === "failed" ? "border-bad bg-bad" : step.state === "current" ? "border-info bg-info" : "border-line-strong"}`} />
        ))}
      </span>
    );
  }
  return (
    <ol aria-label="Preview lifecycle" className="grid grid-cols-7 gap-1">
      {stepsWithState.map((step, index) => (
        <li key={step.stage} className="flex min-w-0 flex-col items-center gap-1 text-center">
          <span className="flex w-full items-center">
            <span aria-hidden className={`h-px flex-1 ${index === 0 ? "invisible" : step.state === "upcoming" ? "bg-line" : "bg-ok"}`} />
            <span aria-hidden className={`flex size-5 shrink-0 items-center justify-center rounded-md border text-[11px] ${markClasses[step.state]}`}>
              {step.state === "done" ? <Check className="size-3" /> : step.state === "failed" ? <X className="size-3" /> : index + 1}
            </span>
            <span aria-hidden className={`h-px flex-1 ${index === steps.length - 1 ? "invisible" : stepsWithState[index + 1]!.state === "upcoming" ? "bg-line" : "bg-ok"}`} />
          </span>
          <span className={`w-full text-[11px] leading-tight break-words ${step.state === "upcoming" ? "text-fg-subtle" : "text-fg"}`}>
            {step.label}
            <span className="sr-only">: {stateWords[step.state]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
