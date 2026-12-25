// What components need to know about their page, while the server renders it.
import { saysSent, type Question } from "./react/questions.ts";
import { currentContext } from "./runtime/context.ts";
import { now } from "./time.ts";

export const questionsOf = (form: string): readonly Question[] | Promise<readonly Question[]> =>
  currentContext().questions[form] ?? [];

export const leaveScriptsOut = () => {
  currentContext().hasNoScripts = true;
};

export const openedAt = () => String(now().getTime());

export const wasSent = (form: string) =>
  saysSent(new URL(currentContext().page, "https://site").search, form);

export const cameFrom = (_before: string | undefined) => currentContext().cameFrom;
