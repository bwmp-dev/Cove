import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { composeLines, wizardSteps, type WizardStep } from "../lib/new-resource";
import { Button, DefinitionList } from "./ui";

// Earlier steps stay reachable so people can change a choice; later steps open only through Continue.
export function StepIndicator({ step, onStep }: { step: WizardStep; onStep: (step: WizardStep) => void }) {
  return (
    <nav aria-label="New resource steps" className="px-4 pt-4 sm:px-6">
      <ol className="grid grid-cols-4 gap-2 border-b border-line pb-3 sm:flex sm:gap-8">
        {wizardSteps.map((name, index) => {
          const target = index as WizardStep;
          const marker = (
            <span
              aria-hidden
              className={`flex size-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-medium tabular-nums ${
                index === step ? "border-info-line bg-info-tint text-fg" : index < step ? "border-line-strong text-fg" : "border-line text-fg-subtle"
              }`}
            >
              {index < step ? <Check className="size-3" /> : index + 1}
            </span>
          );
          const itemClass = "flex min-h-8 flex-col items-start gap-1 text-[13px] sm:flex-row sm:items-center sm:gap-2 pointer-coarse:min-h-10";
          return (
            <li key={name} className="min-w-0">
              {index < step ? (
                <button type="button" onClick={() => onStep(target)} className={`${itemClass} rounded text-fg-muted hover:text-fg`}>
                  {marker}
                  <span>
                    {name}
                    <span className="sr-only">, completed</span>
                  </span>
                </button>
              ) : (
                <span aria-current={index === step ? "step" : undefined} className={`${itemClass} ${index === step ? "font-medium text-fg" : "text-fg-subtle"}`}>
                  {marker}
                  {name}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function StepHeading({ id, title, description, actions }: { id: string; title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 basis-64">
        <h2 id={id} tabIndex={-1} className="text-sm font-semibold text-fg">
          {title}
        </h2>
        {description && <p className="mt-1 text-xs text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

// Stays at the bottom of the viewport so the next action is reachable on long steps and on phones.
export function WizardFooter({ step, back, status, primary }: { step: WizardStep; back: ReactNode; status?: ReactNode; primary: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 mt-6 border-t border-line bg-panel px-4 py-3 sm:px-6">
      <div className="flex items-center gap-3">
        {back}
        <span className="hidden shrink-0 text-xs text-fg-muted tabular-nums sm:inline">
          Step {step + 1} of {wizardSteps.length}
        </span>
        <span className="min-w-0 flex-1 truncate text-right text-xs text-fg-muted">{status}</span>
        {primary}
      </div>
    </div>
  );
}

export function ComposePreview({ compose, label }: { compose: string; label: string }) {
  const lines = composeLines(compose);
  return (
    // Focusable so the file can be scrolled with the keyboard.
    <pre role="region" aria-label={label} tabIndex={0} className="max-h-[32rem] overflow-auto rounded-md border border-line bg-panel py-2 font-mono text-xs leading-5 text-fg">
      {lines.map((line, index) => (
        // Lines have no identity of their own; the index is their position in a read-only file.
        <span key={index} className="block w-max min-w-full pr-3">
          <span aria-hidden className="inline-block w-10 pr-3 text-right text-fg-subtle tabular-nums select-none">
            {index + 1}
          </span>
          {line}
        </span>
      ))}
    </pre>
  );
}

export function ReviewGroup({ title, step, onEdit, items, children }: { title: string; step: WizardStep; onEdit: (step: WizardStep) => void; items: { term: string; value: ReactNode }[]; children?: ReactNode }) {
  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center gap-2">
        <h3 className="text-[13px] font-semibold text-fg">{title}</h3>
        <span className="text-xs text-fg-subtle">Step {step + 1}</span>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onEdit(step)}>
          Edit<span className="sr-only"> {title}</span>
        </Button>
      </div>
      <DefinitionList compact items={items} />
      {children}
    </div>
  );
}
