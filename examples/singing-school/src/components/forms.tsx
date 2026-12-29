import type { ComponentProps, ReactNode } from "react";

/** Signing in first keeps people from filling in a form that they would lose on the way. */
export const ComeIn = ({
  backTo,
  children,
}: {
  backTo: "/classes" | "/lessons";
  children: ReactNode;
}) => (
  <a href={`/come-in?returnTo=${backTo}`} className="button-quiet">
    {children}
  </a>
);

/** What stopped it, in one sentence. */
export const Problem = ({ children }: { children: ReactNode }) =>
  children ? (
    <p
      role="alert"
      className="border-lac bg-mango/25 text-ink mt-3 border-l-8 px-4 py-2 font-medium"
    >
      {children}
    </p>
  ) : null;

export const WhoComes = ({
  names,
  label,
  ...input
}: ComponentProps<"input"> & { names: string[]; label: string }) => (
  <label className="block">
    <span className="font-semibold">{label}</span>
    <input defaultValue={names[0]} {...input} list="names" autoComplete="off" />
    <datalist id="names">
      {names.map((name) => (
        <option key={name}>{name}</option>
      ))}
    </datalist>
  </label>
);
