// What components need to know about their page, in the browser.
import { formAnchor } from "@repo/definition/wire";

import { formPath, saysSent, type Question } from "./react/questions.ts";
import { wayBack } from "./react/way-back.ts";

const asked = new Map<string, Promise<readonly Question[]>>();

/** The server wrote the questions into the form. Only after a navigation does the browser ask. */
export function questionsOf(form: string): readonly Question[] | Promise<readonly Question[]> {
  const rendered = document.querySelector<HTMLFormElement>(
    `form[action="${CSS.escape(formPath(form))}"]`,
  );
  const written = rendered?.dataset["questions"];
  if (written !== undefined) return JSON.parse(written);
  const questions = asked.get(form) ?? askFor(form);
  asked.set(form, questions);
  return questions;
}

async function askFor(form: string) {
  const response = await fetch(formPath(form), { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`The questions of ${form} didn't load.`);
  // SAFETY: The Runtime answers this address with the same questions that the server renders.
  const { questions } = (await response.json()) as { questions: readonly Question[] };
  return questions;
}

/** The server wrote it into the page. After a navigation the page says what the site has. */
export const thanksOf = (form: string) =>
  document.getElementById(formAnchor(form))?.dataset["thanks"] ?? null;

/** A page that the browser renders has its scripts already. */
export const leaveScriptsOut = () => {};

/** The server wrote it. After a navigation nobody needs it, because the browser counts itself. */
export const openedAt = () => "";

export const wasSent = (form: string) => saysSent(location.search, form);

/**
 * `before` is the page that the router showed last. The browser itself only knows the one before the
 * page that the server rendered.
 */
export const cameFrom = (before: string | undefined) => {
  const { href, pathname, search } = location;
  const isBefore = before !== undefined && before !== pathname + search;
  return wayBack(isBefore ? before : document.referrer, href);
};
