import { Accounts, CurrentAccount } from "@repo/accounts";
import { readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { Database, readerFor } from "@repo/module/runtime";
import { checkingPayment } from "@repo/payments";
import * as Effect from "effect/Effect";

import { cartOfOrder, isTheirs } from "../cart/owner.ts";
import { orderUrl } from "../order-page/url.ts";
import { findOrders, type OrderRow } from "../orders/rows.ts";
import { marketOfCart } from "../prices/markets.ts";
import { completed, type Typed, typedFor } from "./answers.ts";
import { offers, quoteFor } from "./quote.ts";

/** An order that its buyer still works on, with the cart that it is made of. */
export interface Draft {
  readonly order: OrderRow;
  /** Whose cart it is. */
  readonly owner: string;
}

/** Only the owner may resume an order or check its payment. */
export const findCheckout = Effect.fnUntraced(function* (secret: string) {
  const { sql, hasModule } = yield* Database;
  const missing = { order: null, draft: null, ended: null };
  if (!hasModule("shop")) return missing;
  const [order] = yield* findOrders(sql`secret = ${secret}`);
  if (!order || !(yield* isTheirs)(order)) return missing;
  if (order.status !== "draft") return { order, draft: null, ended: yield* orderUrl(order) };
  if (order.payment_id !== null) {
    const ended = yield* checkingPayment(order.payment_id);
    if (ended) return { order, draft: null, ended };
  }
  const cart = yield* cartOfOrder(order.id);
  return { order, draft: cart ? { order, owner: cart.owner } : null, ended: null };
});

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
      payBy: order.pay_by,
      recipient: order.recipient ?? "",
      billing: order.draft_billing,
      ...(delivery !== null && { delivery }),
    } satisfies Partial<Typed>;
  const accountId = yield* (yield* CurrentAccount).id;
  if (accountId === null) return typed;
  const person = (yield* (yield* Accounts).describe([accountId])).get(accountId);
  return {
    ...(person && person.phone !== null && { phone: person.phone }),
    ...typed,
    email: person?.email ?? "",
    name: person?.name ?? "",
  };
});

interface Asked {
  readonly typed: Partial<Typed>;
  readonly previousSeen?: string | undefined;
  /** The country whose fields the page had, if it isn't the one that they chose. */
  readonly fieldsOf?: string | undefined;
  /** Where the visitor probably is, such as "IN", until they say it. */
  readonly from: string | null;
}

/** What the checkout shows for what the buyer has said so far. */
export const lookAt = Effect.fnUntraced(function* (
  { order, owner }: Draft,
  { typed: asked, fieldsOf, from, previousSeen }: Asked,
) {
  const { countries: deliverTo } = yield* marketOfCart(owner);
  const known = yield* knownAbout(order);
  const all = completed(asked, { ...(from !== null && { country: from }), ...known });
  const country = deliverTo.includes(all.country) ? all.country : (deliverTo[0] ?? "");
  const reader = yield* readerFor(order.language);
  const place = placeForm(country, reader);
  if (!place) throw new Error(`The site delivers to ${country}, and there is no such country.`);
  const typed = typedFor(country, fieldsOf ?? order.address?.country ?? country, all);
  const { billing } = typed;
  // Until they choose one, a company is where the order goes.
  const billTo = billing && (placeForm(billing.place.country, reader) ?? place);
  const { place: to, mistakes } = readPlace(place, typed);
  const wrongPostcode = typed.postcode ? mistakes.postcode : undefined;
  // With a typing mistake, nobody knows yet whether something goes there.
  const quote = yield* quoteFor(
    owner,
    order,
    wrongPostcode === undefined ? to : { ...to, postcode: "" },
  );
  return {
    outsideMarket: !!asked.country && !deliverTo.includes(asked.country),
    countries: deliverTo,
    place,
    billTo,
    typed: {
      ...typed,
      // The postcode mostly says the state.
      region: typed.region || to.region,
      billing: billing &&
        billTo && { ...billing, place: { ...billing.place, country: billTo.country } },
    },
    /** What the buyer can already read about what they typed. */
    mistakes: wrongPostcode === undefined ? {} : { postcode: wrongPostcode },
    quote:
      previousSeen && !offers(quote, previousSeen) ? { ...quote, requiresAcceptance: true } : quote,
  };
});
export type Look = Effect.Success<ReturnType<typeof lookAt>>;
