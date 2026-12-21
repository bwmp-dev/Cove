import type { ReactNode } from "react";

export function ViewSwitcher<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (view: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 gap-4 overflow-x-auto border-b border-line text-[13px] font-medium">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className="min-h-10 shrink-0 border-b-2 border-transparent px-1 text-fg-muted hover:text-fg focus-visible:-outline-offset-2 aria-pressed:border-fg aria-pressed:text-fg pointer-coarse:min-h-11"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
