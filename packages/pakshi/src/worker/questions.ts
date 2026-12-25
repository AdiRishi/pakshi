import type { SiteDefinition } from "@repo/definition";

import type { Question } from "../react/questions.ts";
import type { Ask } from "../runtime/calls.ts";

export interface QuestionsByForm {
  readonly [form: string]: readonly Question[];
}

/**
 * Looks up what staff ask in the site's forms, before the page renders. A form that waited for them
 * would arrive after the rest of the page, and a browser without JavaScript never shows that.
 */
export function questionsFor(
  { method, headers }: Request,
  { collections }: SiteDefinition,
  ask: Ask,
): Promise<QuestionsByForm> | QuestionsByForm {
  const forms = Object.keys(collections).filter((name) => collections[name]?.staffQuestions);
  const isPage = method === "GET" && headers.get("Accept")?.includes("text/html");
  return forms.length && isPage ? ask<QuestionsByForm>("forms.questions", { forms }) : {};
}
