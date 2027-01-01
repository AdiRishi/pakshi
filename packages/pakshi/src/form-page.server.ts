// What components need to know about their page, while the server renders it.
import { inputsOf, sentByVisitors } from "@repo/definition";
import { chooseLanguage, offline } from "@repo/definition/texts";
import { formProtected } from "@repo/definition/wire";
import { authorError } from "@repo/module/site";

import { type Context, currentContext } from "./calling/context.ts";
import type { ActionDescription } from "./page/call.ts";
import type { OpenedForm, SentForm } from "./react/opened-form.ts";
import { saysSent } from "./react/questions.ts";
import { languageHere } from "./scope.ts";
import { now } from "./time.ts";
import { nameOfForm } from "./worker/posted-form.ts";

export function sentForm(form: string): SentForm | Promise<SentForm | null> {
  const { words, site } = currentContext();
  const { fields = {} } = site.definition.collections[form] ?? {};
  const challenge = formProtected(site.definition, form);
  return {
    ...(challenge && {
      turnstile: true,
      scriptsRequired: offline.in(chooseLanguage(currentContext().reads, site.definition))(
        "scriptsRequired",
      ),
    }),
    questions: words.questions[form] ?? [],
    inputs: inputsOf(sentByVisitors(fields)),
  };
}

/** The language of the page, and the time zone of the business. */
export function placeOfPage(_address: string) {
  const { definition } = currentContext().site;
  return { language: languageHere(definition), timeZone: definition.timeZone };
}

/** What staff say in the place of the page, once a visitor has sent this form. */
export function thanksOf(form: string) {
  const { thanks } = currentContext().words;
  return thanks?.form === form ? thanks.text : null;
}

export const leaveScriptsOut = () => {
  currentContext().hasNoScripts = true;
};

export const openedAt = () => String(now().getTime());

export const wasSent = (form: string) =>
  saysSent(new URL(currentContext().page, "https://site").search, form);

export const cameFrom = (_before: string | undefined) => currentContext().cameFrom;

/** The page itself, with the query that says which action a form on it is for. */
export const addressOfPage = () => currentContext().page;

/** Which form of a page has said what came of it. If two are really the same, the first one does. */
const shownBy = new WeakMap<Context, string>();

/** What the inputs of a form need from its fields, and what came of it if it was just sent. */
export function openForm(
  {
    url = "",
    describeForm,
  }: { readonly url?: string; readonly describeForm?: () => ActionDescription },
  { id, fixed }: { readonly id: string; readonly fixed: string },
): OpenedForm | Promise<OpenedForm | null> {
  if (!describeForm) throw authorError("Only an action of this site has a form.");
  const context = currentContext();
  const { posted, done } = context;
  const isThisOne = posted
    ? posted.action === url && posted.fixed === fixed
    : done !== null && done === nameOfForm(url, fixed);
  if (isThisOne && !shownBy.has(context)) shownBy.set(context, id);
  const isFirst = isThisOne && shownBy.get(context) === id;
  return {
    ...describeForm(),
    posted: isFirst && posted?.sent ? { typed: posted.typed, answer: posted.sent.answer } : null,
    isDone: isFirst && !posted,
  };
}
