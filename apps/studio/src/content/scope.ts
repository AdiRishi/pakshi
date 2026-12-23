import { createContext, use } from "react";

import type { Input, Inputs, Problems } from "./inputs.ts";

/** Receives the current value, so an update that runs late, such as Undo, never revives stale data. */
export type Amend = (current: Input) => Input;

interface FieldScope {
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
