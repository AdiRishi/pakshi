import { CurrentAccount, Accounts } from "@repo/accounts";
import { placeForm } from "@repo/addresses/world";
import type { Reader } from "@repo/definition/texts";
import { Database, readerFor, Site } from "@repo/module/runtime";
import { goOn, html, leave, show, type Visit } from "@repo/pages";
import { Books } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { explainCode } from "../cart/explain-code.ts";
import { isTheirs } from "../cart/owner.ts";
import { findOrders, type OrderRow } from "../orders/rows.ts";
import { shopOfSite } from "../site.ts";
import { forVisitors } from "../texts/index.ts";
import { check, fieldsOf, readTyped, type Mistakes, type Typed, typedFor } from "./answers.ts";
import { checkoutForm } from "./form.ts";
import { goToPay } from "./pay.ts";
import { quoteFor, textOf } from "./quote.ts";

const pathOf = ({ secret }: OrderRow) => `/pakshi/checkout/${secret}`;

const message = Effect.fnUntraced(function* (
  visit: Visit,
  [title, why]: readonly [string, string],
  back: string,
  status = 200,
) {
  const say = forVisitors.in(visit.language);
  return yield* show(visit, {
    title,
    status,
    body: html`<p class="lead">${why}</p>
      <p><a class="button second" href="${back}" target="_top">${say("back")}</a></p>`,
  });
});

/**
 * The order of this address, with the cart that it is made of, if it is the visitor's. The page speaks
 * the language that the site has asked for, and else that of the browser, which the order then keeps.
 */
const findOrder = Effect.fnUntraced(function* (asked: Visit) {
  const { url } = asked;
  const { sql } = yield* Database;
  const [order] = yield* findOrders(sql`secret = ${url.pathname.split("/")[3] ?? ""}`);
  if (!order || !(yield* isTheirs)(order)) return { visit: asked, order: null, owner: null };
  const [cart] = yield* sql<{ owner: string }>`SELECT owner FROM shop_carts
    WHERE order_id = ${order.id}`;
  const language = order.follows_browser ? asked.language : yield* readerFor(order.language);
  return {
    visit: { ...asked, language },
    order: { ...order, language: language.tag },
    owner: cart?.owner ?? null,
  };
});

/** What the page says instead once nobody can change the order any more. */
const instead = Effect.fnUntraced(function* (visit: Visit, order: OrderRow | null) {
  const say = forVisitors.in(visit.language);
  if (!order) return yield* message(visit, [say("lost"), say("lostWhy")], "/", 404);
  const { address } = yield* Site;
  if (order.state === "open" || order.state === "closed" || order.payment_id === null)
    return yield* message(visit, [say("closed"), say("closedWhy")], order.came_from);
  // Its payment knows whether the money is there, and where the buyer goes then.
  const payment = yield* (yield* Books).payments.one(order.payment_id);
  return yield* leave(visit, new URL(`/pakshi/pay/${payment?.secret ?? ""}`, address));
});

const readPerson = Schema.decodeUnknownOption(
  Schema.Struct({ email: Schema.String, name: Schema.NullOr(Schema.String) }),
);

/** What the buyer typed the last time, or what their account says. */
const knownAbout = Effect.fnUntraced(function* (order: OrderRow) {
  const { email, name, phone, address, country, delivery_id: delivery } = order;
  const typed = {
    ...address,
    ...(phone !== null && { phone }),
    ...(country !== null && { country }),
  };
  if (email !== null && name !== null)
    return {
      ...typed,
      email,
      name,
      ...(delivery !== null && { delivery }),
    } satisfies Partial<Typed>;
  const accountId = yield* (yield* CurrentAccount).id;
  if (accountId === null) return typed;
  const account = (yield* (yield* Accounts).describe([accountId])).get(accountId);
  const person = Option.getOrUndefined(readPerson(account));
  return { ...typed, email: person?.email ?? "", name: person?.name ?? "" };
});

const look = Effect.fnUntraced(function* (order: OrderRow, owner: string, form: FormData) {
  const { deliverTo } = yield* shopOfSite;
  const typed = readTyped(form, yield* knownAbout(order));
  const country = deliverTo.includes(typed.country) ? typed.country : (deliverTo[0] ?? "");
  const from = form.get(fieldsOf) ?? order.address?.country ?? country;
  return {
    countries: deliverTo,
    typed: typedFor(country, from, typed),
    quote: yield* quoteFor(owner, order, country),
  };
});

/** Every country that a site can name has one. */
function placeOf(country: string, reader: Reader) {
  const form = placeForm(country, reader);
  if (!form) throw new Error(`The site delivers to ${country}, and there is no such country.`);
  return form;
}

const showForm = Effect.fnUntraced(function* (
  visit: Visit,
  order: OrderRow,
  { quote, countries, typed }: Effect.Success<ReturnType<typeof look>>,
  { mistakes = {}, trouble = null }: { mistakes?: Mistakes; trouble?: string | null } = {},
) {
  const { language } = visit;
  const say = forVisitors.in(language);
  if (!quote.things.length)
    return yield* message(visit, [say("nothing"), say("nothingWhy")], order.came_from);
  const { problem } = quote.code;
  const page = checkoutForm({
    path: pathOf(order),
    back: order.came_from,
    quote,
    countries,
    language,
    place: placeOf(quote.country, language),
    typed,
    mistakes,
    codeProblem: problem && (yield* explainCode(problem, quote.currency, language)),
    trouble,
  });
  return yield* show(visit, page);
});

export const showCheckout = Effect.fnUntraced(function* (asked: Visit) {
  const { visit, order, owner } = yield* findOrder(asked);
  if (order?.state !== "open" || owner === null) return yield* instead(visit, order);
  return yield* showForm(visit, order, yield* look(order, owner, new FormData()));
});

export const answerCheckout = Effect.fnUntraced(function* (asked: Visit, form: FormData) {
  const { visit, order, owner } = yield* findOrder(asked);
  if (order?.state !== "open" || owner === null) return yield* instead(visit, order);
  const say = forVisitors.in(visit.language);
  const seen = yield* look(order, owner, form);
  if (form.get("looks") === "yes" || !seen.quote.things.length)
    return yield* showForm(visit, order, seen);
  const place = placeOf(seen.quote.country, visit.language);
  const checked = check(seen.typed, seen.quote, place, say);
  if ("mistakes" in checked) return yield* showForm(visit, order, seen, checked);
  if (form.get("seen") !== textOf(seen.quote))
    return yield* showForm(visit, order, seen, { trouble: say("changed") });

  const url = yield* goToPay(order, seen.quote, checked.answers).pipe(
    Effect.map((address) => new URL(address)),
    Effect.catchTag("Refusal", (refusal) => Effect.succeed(refusal)),
  );
  if (!(url instanceof URL)) {
    // Somebody else was faster, or a provider doesn't take so little.
    const trouble = url.code === "invalid" ? say("tooLittle") : say("changed");
    return yield* showForm(visit, order, yield* look(order, owner, form), { trouble });
  }
  return url.pathname.startsWith("/pakshi/")
    ? yield* goOn(visit, url.pathname)
    : yield* leave(visit, url);
});
