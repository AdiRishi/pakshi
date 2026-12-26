// What components need to know about their page, while the server renders it.
import { currentContext } from "./calling/context.ts";
import { saysSent, type Question } from "./react/questions.ts";
import { now } from "./time.ts";

export const questionsOf = (form: string): readonly Question[] | Promise<readonly Question[]> =>
  currentContext().questions[form] ?? [];

/** What staff say in the place of the page, once a visitor has sent this form. */
export function thanksOf(form: string) {
  const { thanks } = currentContext();
  return thanks?.form === form ? thanks.text : null;
}

export const leaveScriptsOut = () => {
  currentContext().hasNoScripts = true;
};

export const openedAt = () => String(now().getTime());

export const wasSent = (form: string) =>
  saysSent(new URL(currentContext().page, "https://site").search, form);

export const cameFrom = (_before: string | undefined) => currentContext().cameFrom;
