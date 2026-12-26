import type { SiteDefinition } from "@repo/definition";

import type { Ask } from "../calling/calls.ts";
import type { Question } from "../react/questions.ts";
import { languageHere } from "../scope.ts";

const isForPeople = ({ method, headers }: Pick<Request, "method" | "headers">) =>
  method === "GET" && headers.get("Accept")?.includes("text/html") === true;

export interface QuestionsByForm {
  readonly [form: string]: readonly Question[];
}

/** What staff ask in the site's forms. */
function questionsFor(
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
async function thanksOn(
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

/** What staff write for the forms of a page. */
export interface WordsOfStaff {
  readonly questions: QuestionsByForm;
  readonly thanks: Thanks | null;
}

/**
 * Looks it up beside the queries of the page. A form that waited for it would arrive after the rest of
 * the page, and a browser without JavaScript never shows that.
 */
export function askForWords(
  request: Request,
  definition: SiteDefinition,
  ask: Ask,
): Promise<WordsOfStaff> {
  const asked = Promise.all([
    questionsFor(request, definition, ask),
    thanksOn(request, definition, ask),
  ]).then(([questions, thanks]) => ({ questions, thanks }));
  // Where no page renders, such as after a redirect, nobody waits for it.
  asked.catch(() => undefined);
  return asked;
}
