import type { FieldDefinition } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { createContext, use, type ReactNode } from "react";

import type { Change } from "./change.ts";
import type { Titles } from "./describe.ts";

export type Problem = StaffRefusal["problems"][number];

/** What a field has to know about the place where somebody fills it in. */
export interface Editing {
  /** The collection that has these fields. An action's input has the one it belongs to. */
  readonly collection: string;
  readonly area: "content" | "records" | "accounts";
  /** The language that somebody writes in, or the first one of the site. */
  readonly language: string;
  readonly titles: Titles;
  /** By the path of the field, such as "sections.2.title". */
  readonly problems: ReadonlyMap<string, Problem>;
  /** Where the words of this language are still missing, by the same paths. Nobody has to have asked. */
  readonly missing?: readonly string[];
  /** What items are called, by their ID, also one that has no words in this language yet. */
  readonly names?: ReadonlyMap<string, string>;
  /** Grows with each try to finish, so that what is folded can open where a problem is. */
  readonly tries: number;
  readonly readOnly: boolean;
  /** Whether what the site needs can still be missing, as for somebody without an account. */
  readonly canWait?: boolean;
  /** Days that somebody may want to choose, because they are in the record that this is about. */
  readonly days?: readonly string[];
  /** Puts back what a colleague saved, for a field that they changed in the meantime. */
  readonly takeTheirs?: (path: string) => (() => void) | undefined;
  /**
   * What comes before the web address of this page, such as "about/" or "" for one at the top.
   * Without it, it isn't known until somebody publishes the page.
   */
  readonly addressAbove?: string | undefined;
  /** Something below a field, such as the same text in another language. */
  readonly below?: (field: FieldPlace) => ReactNode;
  /** The field that somebody wants to get to. What is folded around it opens. */
  readonly reached?: { readonly path: string } | undefined;
}

export interface FieldPlace {
  readonly field: FieldDefinition;
  readonly path: string;
  readonly onChange: (change: Change) => void;
}

const Place = createContext<Editing | undefined>(undefined);
export const EditingProvider = Place.Provider;

export function useEditing() {
  const editing = use(Place);
  if (!editing) throw new Error("A field that somebody fills in needs an EditingProvider.");
  return editing;
}

/** The sentence below a field, if it stops somebody from finishing. */
export const useProblem = (path: string) => useEditing().problems.get(path)?.message;

export const problemsBelow = (problems: Editing["problems"], path: string) =>
  [...problems.keys()].some((place) => place === path || place.startsWith(`${path}.`));

/** What a refusal says about each field. A field that somebody has changed since then is left out. */
export const problemsOf = (
  error: Error | null | undefined,
  isAsBefore: (problem: Problem) => boolean = () => true,
): readonly Problem[] => (error instanceof StaffRefusal ? error.problems.filter(isAsBefore) : []);

export const byPath = (problems: readonly Problem[]) =>
  new Map(problems.map((problem) => [problem.path, problem]));
