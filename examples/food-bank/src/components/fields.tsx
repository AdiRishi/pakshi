import type { ReactNode } from "react";

export function Field({
  label,
  help,
  problem,
  children,
}: {
  label: string;
  help?: string;
  problem?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="font-bold">{label}</span>
      {help && <span className="text-river block text-base">{help}</span>}
      <span className="mt-1.5 block">{children}</span>
      {problem && (
        <span role="alert" className="text-berry mt-1 block text-base font-bold">
          {problem}
        </span>
      )}
    </label>
  );
}

/** Large boxes to tap, for a few choices that people should see all at once. */
export function Choices({
  legend,
  problem,
  children,
}: {
  legend: string;
  problem?: string;
  children: ReactNode;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 font-bold">{legend}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
      {problem && (
        <p role="alert" className="text-berry mt-1 text-base font-bold">
          {problem}
        </p>
      )}
    </fieldset>
  );
}

const choice =
  "inline-flex min-h-12 items-center rounded-md border-2 border-tin px-4 py-2 select-none hover:border-river has-checked:border-ink has-checked:bg-ink has-checked:text-white has-disabled:opacity-50 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-river";

export function Checkbox({ name, value, label }: { name: string; value?: string; label: string }) {
  return (
    <label className={choice}>
      <input type="checkbox" name={name} value={value} className="sr-only" />
      {label}
    </label>
  );
}

export function Radio({
  name,
  value,
  label,
  checked,
  disabled,
  onChoose,
}: {
  name: string;
  value: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChoose: () => void;
}) {
  return (
    <label className={choice}>
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={onChoose}
        className="sr-only"
      />
      {label}
    </label>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="bg-berry rounded-md px-4 py-3 font-bold text-white">
      {children}
    </p>
  );
}
