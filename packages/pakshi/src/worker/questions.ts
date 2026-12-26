import type { SiteDefinition } from "@repo/definition";

import type { Ask } from "../calling/calls.ts";
import type { Question } from "../react/questions.ts";
import { languageHere } from "../scope.ts";

const isForPeople = ({ method, headers }: Pick<Request, "method" | "headers">) =>
  method === "GET" && headers.get("Accept")?.includes("text/html") === true;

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
  const isPage = isForPeople({ method, headers });
  return forms.length && isPage ? ask("forms.questions", { forms }) : {};
}

/** What staff say to somebody who has just sent a form, and which one. */
export interface Thanks {
  readonly form: string;
  readonly text: string | null;
}

/** Looks it up for a browser without JavaScript, which comes back to the page with `?sent=<form>`. */
export async function thanksOn(
  request: Request,
  definition: SiteDefinition,
  ask: Ask,
): Promise<Thanks | null> {
  const { searchParams } = new URL(request.url);
  const form = searchParams.get("sent") ?? "";
  if (definition.collections[form]?.made !== "form" || !isForPeople(request)) return null;
  const language = languageHere(definition);
  return { form, text: await ask("forms.thanks", { form, language }) };
}
