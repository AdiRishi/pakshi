import type { ComponentProps, ReactNode } from "react";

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
      {help && <span className="text-plum block text-base">{help}</span>}
      <span className="mt-1.5 block">{children}</span>
      {problem && (
        <span role="alert" className="text-tomato mt-1 block text-base font-bold">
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
        <p role="alert" className="text-tomato mt-1 text-base font-bold">
          {problem}
        </p>
      )}
    </fieldset>
  );
}

const choice =
  "inline-flex min-h-12 items-center rounded-lg border-2 border-plum px-4 py-2 select-none hover:border-ink has-checked:border-ink has-checked:bg-ink has-checked:text-white has-disabled:opacity-50 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-cobalt";

type Choice = Omit<ComponentProps<"input">, "className"> & { label: string };

export const Checkbox = ({ label, ...input }: Choice) => (
  <label className={choice}>
    <input type="checkbox" {...input} className="sr-only" />
    {label}
  </label>
);

export const Radio = (choice: Choice) => <Checkbox {...choice} type="radio" />;

export function Problem({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="bg-tomato rounded-lg px-4 py-3 font-bold text-white">
      {children}
    </p>
  );
}
