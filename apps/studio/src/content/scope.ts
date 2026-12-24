import { createContext, use, type ComponentType } from "react";

import type { Input, InputOf, Inputs, Problems } from "./inputs.ts";

/** Receives the current value, so an update that runs late, such as Undo, never revives stale data. */
export type Amend = (current: Input) => Input;

export interface ReferenceFieldProps {
  label: string;
  input: InputOf<"reference">;
  onChange: (amend: Amend) => void;
}

interface FieldScope {
  /** Published entries and private records explain the same problem differently. */
  area: "content" | "records";
  /** Finds entries or records to point at. */
  Reference: ComponentType<ReferenceFieldProps>;
  /** The language being written. */
  locale: string;
  readOnly: boolean;
  problems: Problems;
  /** Rises each time Studio points out problems, so collapsed blocks can open to show them. */
  attempt: number;
  /** The language a translator works from, with its values. */
  source: { locale: string; inputs: Inputs } | undefined;
}

const ScopeContext = createContext<FieldScope | undefined>(undefined);
export const ScopeProvider = ScopeContext;

export function useScope() {
  const scope = use(ScopeContext);
  if (!scope) throw new Error("This field needs an entry to edit.");
  return scope;
}
