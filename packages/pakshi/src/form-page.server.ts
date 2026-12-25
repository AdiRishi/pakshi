// What `<Form>` needs to know about its page, while the server renders it.
import { saysSent, type Question } from "./react/questions.ts";
import { currentContext } from "./runtime/context.ts";
import { now } from "./time.ts";

export const questionsOf = (form: string): readonly Question[] | Promise<readonly Question[]> =>
  currentContext().questions[form] ?? [];

export const openedAt = () => String(now().getTime());

export const wasSent = (form: string) =>
  saysSent(new URL(currentContext().page, "https://site").search, form);
