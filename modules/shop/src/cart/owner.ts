import { CurrentAccount } from "@repo/accounts";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const readOwners = rowsOf(Schema.Struct({ owner: Schema.String }));

export const cartOfOrder = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  const [cart] = yield* readOwners(sql`SELECT owner FROM shop_carts WHERE order_id = ${order}`);
  return cart;
});

/** Whoever asks: the ID of their account, or of their browser as long as they aren't signed in. */
export const currentBuyer = Effect.gen(function* () {
  const { visitor } = yield* Call;
  const accountId = yield* (yield* CurrentAccount).id;
  return { accountId, guest: visitor?.guest ?? null };
});

/** Guest cookies and account IDs can contain the same text. */
export const guestCart = (guest: string | null) => (guest === null ? null : `guest:${guest}`);

/** Whose cart it is. A guest's browser remembers it from then on. */
export const cartOwner = Effect.gen(function* () {
  const { visitor, rememberGuest } = yield* Call;
  const { accountId, guest } = yield* currentBuyer;
  const owner = accountId ?? guestCart(guest);
  if (!visitor || owner === null)
    return yield* new Refusal({
      code: "invalid",
      message: "A cart belongs to a visitor, and a handler has none.",
      fix: "Use site.shop.cart and site.shop.checkout in a server function.",
    });
  if (accountId === null) rememberGuest();
  return owner;
});

/**
 * Whether something belongs to whoever asks. A handler may see everything. Several people can use a
 * browser, so what belongs to an account needs that account, also in the browser where it began.
 */
export const isTheirs = Effect.gen(function* () {
  const { visitor } = yield* Call;
  const { accountId, guest } = yield* currentBuyer;
  return (row: { readonly account_id: string | null; readonly guest: string | null }) =>
    visitor === null ||
    (row.account_id === null
      ? accountId === null && row.guest !== null && row.guest === guest
      : row.account_id === accountId);
});
