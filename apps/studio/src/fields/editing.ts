import type { Json } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { createContext, use } from "react";
import { useTranslation } from "react-i18next";

import type { Titles } from "./describe.ts";
import { isBlank } from "./values.ts";

export type Problem = StaffRefusal["problems"][number];

/** What a field has to know about the place where somebody fills it in. */
export interface Editing {
  /** The collection that has these fields. An action's input has the one it belongs to. */
  readonly collection: string;
  readonly area: "content" | "records";
  /** The language that somebody writes in, or the first one of the site. */
  readonly language: string;
  readonly titles: Titles;
  /** By the path of the field, such as "sections.2.title". */
  readonly problems: ReadonlyMap<string, Problem>;
  /** Grows with each try to finish, so that what is folded can open where a problem is. */
  readonly tries: number;
  readonly readOnly: boolean;
  /** Days that somebody may want to choose, because they are in the record that this is about. */
  readonly days?: readonly string[];
  /** Keeps a file that travels with the next save, and gives its number for `{ $file }`. */
  readonly attach: (file: File) => number;
}

const Place = createContext<Editing | undefined>(undefined);
export const EditingProvider = Place.Provider;

export function useEditing() {
  const editing = use(Place);
  if (!editing) throw new Error("A field that somebody fills in needs an EditingProvider.");
  return editing;
}

/** The sentence below a field, if it stops somebody from finishing. */
export function useProblem(path: string, value: Json | undefined) {
  const { t, i18n } = useTranslation();
  const problem = useEditing().problems.get(path);
  if (!problem) return undefined;
  if (isBlank(value)) return t("fields.required");
  return i18n.language === "en" ? problem.message : t("fields.wrong");
}

export const problemsBelow = (problems: Editing["problems"], path: string) =>
  [...problems.keys()].some((place) => place === path || place.startsWith(`${path}.`));

/** What a refusal says about each field. A field that somebody has changed since then is left out. */
export const problemsOf = (
  error: Error | null | undefined,
  isAsBefore: (problem: Problem) => boolean = () => true,
): readonly Problem[] => (error instanceof StaffRefusal ? error.problems.filter(isAsBefore) : []);

export const byPath = (problems: readonly Problem[]) =>
  new Map(problems.map((problem) => [problem.path, problem]));
