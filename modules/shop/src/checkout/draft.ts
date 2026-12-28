import { Accounts, CurrentAccount } from "@repo/accounts";
import { readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { Database, readerFor } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { cartOfOrder, isTheirs } from "../cart/owner.ts";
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

/** The order of this checkout, if it is the visitor's. `draft` is `null` once nobody can change it. */
export const findCheckout = Effect.fnUntraced(function* (secret: string) {
  const { sql, hasModule } = yield* Database;
  if (!hasModule("shop")) return { order: null, draft: null };
  const [order] = yield* findOrders(sql`secret = ${secret}`);
  if (!order || !(yield* isTheirs)(order)) return { order: null, draft: null };
  const cart = yield* cartOfOrder(order.id);
  const draft: Draft | null =
    cart && order.status === "draft" ? { order, owner: cart.owner } : null;
  return { order, draft };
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
    // The postcode mostly says the state.
    typed: typed.region ? typed : { ...typed, region: to.region },
    /** What the buyer can already read about what they typed. */
    mistakes: wrongPostcode === undefined ? {} : { postcode: wrongPostcode },
    quote:
      previousSeen && !offers(quote, previousSeen) ? { ...quote, requiresAcceptance: true } : quote,
  };
});
export type Look = Effect.Success<ReturnType<typeof lookAt>>;
