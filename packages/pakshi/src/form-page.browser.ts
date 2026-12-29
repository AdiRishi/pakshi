// What components need to know about their page, in the browser.
import { languageInAddress, pickLanguage } from "@repo/definition/texts";
import { formAnchor } from "@repo/definition/wire";

import type { ActionDescription } from "./page/call.ts";
import { siteInBrowser } from "./page/site-in-browser.ts";
import type { OpenedForm, SentForm } from "./react/opened-form.ts";
import { formPath, saysSent } from "./react/questions.ts";
import { wayBack } from "./react/way-back.ts";

type Asked = SentForm | OpenedForm;
const questions = new Map<string, Promise<SentForm | null>>();
const actions = new Map<string, Promise<OpenedForm | null>>();

/** Staff may edit questions and visitors may sign in between visits. */
export function forgetForms() {
  questions.clear();
  actions.clear();
}

/** In milliseconds, before each new try. */
const pauses = [300, 1000, 3000];
const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Asks again if the connection breaks off. `null` if no answer comes at all. */
async function askPatiently<Answer extends Asked>(ask: () => Promise<Answer>) {
  for (const pause of [...pauses, null])
    try {
      return await ask();
    } catch (error) {
      console.error(error);
      if (pause !== null) await wait(pause);
    }
  return null;
}

/** React needs the same promise each time it retries a suspended component before it mounts. */
function once<Answer extends Asked>(
  asked: Map<string, Promise<Answer | null>>,
  name: string,
  ask: () => Promise<Answer>,
) {
  const pending = asked.get(name);
  if (pending) return pending;
  const known = askPatiently(ask);
  asked.set(name, known);
  // Whoever comes to the page later asks again. Until then React may still begin with it again.
  known
    .then(async (answer) => {
      if (answer) return;
      await wait(10_000);
      if (asked.get(name) === known) asked.delete(name);
    })
    .catch(console.error);
  return known;
}

/** The server wrote both into the form. Only after a navigation does the browser ask. */
export function sentForm(form: string): SentForm | Promise<SentForm | null> {
  const rendered = document.querySelector<HTMLFormElement>(
    `form[action="${CSS.escape(formPath(form))}"]`,
  );
  const written = rendered?.dataset["form"];
  return written === undefined ? once(questions, form, () => askFor(form)) : JSON.parse(written);
}

async function askFor(form: string) {
  const response = await fetch(formPath(form), { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`The questions of ${form} didn't load.`);
  // SAFETY: The Runtime answers this address with what the server renders too.
  return (await response.json()) as SentForm;
}

/** The server wrote it into the page. After a navigation the page says what the site has. */
export const thanksOf = (form: string) =>
  document.getElementById(formAnchor(form))?.dataset["thanks"] ?? null;

/** A page that the browser renders has its scripts already. */
export const leaveScriptsOut = () => {};

/** The language of the page with this address, and the time zone of the business. */
export function placeOfPage(address: string) {
  const site = siteInBrowser();
  if (!site) throw new Error("Only a page of the site knows its language and its time zone.");
  const { languages, timeZone } = site;
  const language =
    languageInAddress(new URL(address, location.href), languages) ??
    pickLanguage(navigator.languages.join(), languages);
  return { language, timeZone };
}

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

export const addressOfPage = () => location.pathname + location.search;

/** The server wrote it into the form. After a navigation the action says what its inputs are. */
export function openForm(
  {
    url = "",
    describe,
  }: { readonly url?: string; readonly describe?: () => Promise<ActionDescription> },
  { id }: { readonly id: string; readonly fixed: string },
): OpenedForm | Promise<OpenedForm | null> {
  const written = document.getElementById(id)?.dataset["form"];
  if (written !== undefined) return JSON.parse(written);
  if (!describe) throw new Error("Only an action of this site has a form.");
  return once(actions, url, async () => ({ ...(await describe()), posted: null, isDone: false }));
}
