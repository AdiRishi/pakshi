import { type Said, write } from "@repo/definition/texts";
import { readerFor } from "@repo/module/runtime";
import { goOn, html, leave, show, textIn, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import { explainCode } from "../cart/explain-code.ts";
import type { OrderRow } from "../orders/rows.ts";
import { forVisitors } from "../texts/index.ts";
import { fieldsOf, type Mistakes, typedIn } from "./answers.ts";
import { billingFieldsOf } from "./billing.ts";
import { type Draft, findCheckout, lookAt } from "./draft.ts";
import { checkoutForm } from "./form.ts";
import { displayQuote, needsReview } from "./quote.ts";
import { pageOf } from "./start.ts";
import { submitCheckout } from "./submit.ts";

const message = Effect.fnUntraced(function* (
  visit: Visit,
  [title, why]: readonly [string, string],
  back: string | null,
) {
  const say = forVisitors.in(visit.language);
  const label = say(back === null ? "page.shop" : "back");
  return yield* show(visit, {
    title,
    status: back === null ? 404 : 200,
    body: html`<p class="lead">${why}</p>
      <p><a class="button second" href="${back ?? "/"}" target="_top">${label}</a></p>`,
  });
});

/**
 * The checkout of this address. The page speaks the language that the site has asked for, and else that
 * of the browser, which the order then keeps.
 */
const open = Effect.fnUntraced(function* (asked: Visit) {
  const { order, draft, ended } = yield* findCheckout(asked.params["secret"] ?? "");
  if (ended) return { response: yield* leave(asked, ended) };
  const language =
    order && !order.follows_browser ? yield* readerFor(order.language) : asked.language;
  const visit = { ...asked, language };
  if (!draft) {
    const say = forVisitors.in(language);
    const response = order
      ? yield* message(visit, [say("closed"), say("closedWhy")], order.came_from)
      : yield* message(visit, [say("lost"), say("lostWhy")], null);
    return { response };
  }
  return { visit, draft: { ...draft, order: { ...draft.order, language: language.tag } } };
});

const look = Effect.fnUntraced(function* (visit: Visit, draft: Draft, form: FormData) {
  const country = form.get(fieldsOf);
  const seen = textIn(form, "seen");
  const refreshingAddress = form.get("looks") === "yes" && !needsReview(seen);
  const shown = yield* lookAt(draft, {
    previousSeen: refreshingAddress ? undefined : seen,
    typed: typedIn(form),
    fieldsOf: typeof country === "string" ? country : undefined,
    from: visit.headers.get("CF-IPCountry"),
  });
  const previous = (name: string) =>
    refreshingAddress ? null : textIn(form, name).slice(0, 80) || null;
  return {
    ...shown,
    previousTotal: previous("previousTotal"),
    previousToday: previous("previousToday"),
  };
});

const showForm = Effect.fnUntraced(function* (
  visit: Visit,
  { came_from: back, secret }: OrderRow,
  { quote, mistakes: already, ...seen }: Effect.Success<ReturnType<typeof look>>,
  { mistakes = {}, trouble = null }: { mistakes?: Mistakes; trouble?: Said | null } = {},
) {
  const { language } = visit;
  const say = forVisitors.in(language);
  if (!quote.things.length) return yield* message(visit, [say("nothing"), say("nothingWhy")], back);
  const { problem } = quote.code;
  const page = checkoutForm({
    path: pageOf(secret),
    back,
    quote: yield* displayQuote(quote),
    ...seen,
    language,
    mistakes: { ...already, ...mistakes },
    codeProblem: problem && (yield* explainCode(problem, quote.currency, language)),
    trouble: trouble && write(trouble, language),
  });
  return yield* show(visit, page);
});

export const showCheckout = Effect.fnUntraced(function* (asked: Visit) {
  const opened = yield* open(asked);
  if ("response" in opened) return opened.response;
  const { visit, draft } = opened;
  return yield* showForm(visit, draft.order, yield* look(visit, draft, new FormData()));
});

export const answerCheckout = Effect.fnUntraced(function* (asked: Visit, form: FormData) {
  const opened = yield* open(asked);
  if ("response" in opened) return opened.response;
  const { visit, draft } = opened;
  const seen = yield* look(visit, draft, form);
  if (form.has("looks") || !seen.quote.things.length)
    return yield* showForm(visit, draft.order, seen);
  // Without scripts, they have chosen a country whose fields the page didn't have.
  if (form.has(billingFieldsOf) && seen.billTo && form.get(billingFieldsOf) !== seen.billTo.country)
    return yield* showForm(visit, draft.order, seen, {
      trouble: forVisitors.said("checkCompany"),
    });
  const submitted = yield* submitCheckout(
    draft.order,
    seen,
    textIn(form, "seen"),
    form.get("acceptedChanges") === "yes",
  );
  if ("mistakes" in submitted) return yield* showForm(visit, draft.order, seen, submitted);
  if ("trouble" in submitted)
    return yield* showForm(visit, draft.order, yield* look(visit, draft, form), submitted);
  const { url } = submitted;
  return url.pathname.startsWith("/pakshi/")
    ? yield* goOn(visit, url.pathname)
    : yield* leave(visit, url);
});
