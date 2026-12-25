import { CurrentAccount } from "@repo/accounts";
import { Call, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

/** Whoever asks: the ID of their account, or of their browser as long as they aren't signed in. */
export const currentBuyer = Effect.gen(function* () {
  const { visitor } = yield* Call;
  const accountId = yield* (yield* CurrentAccount).id;
  return { accountId, guest: visitor?.guest ?? null };
});

/** Whose cart it is. A guest's browser remembers it from then on. */
export const cartOwner = Effect.gen(function* () {
  const { visitor, rememberGuest } = yield* Call;
  const { accountId, guest } = yield* currentBuyer;
  const owner = accountId ?? guest;
  if (!visitor || owner === null)
    return yield* new Refusal({
      code: "invalid",
      message: "A cart belongs to a visitor, and a handler has none.",
      fix: "Use site.shop.cart and site.shop.checkout in a server function.",
    });
  if (accountId === null) rememberGuest();
  return owner;
});

/** Whether something belongs to whoever asks. A handler may see everything. */
export const isTheirs = Effect.gen(function* () {
  const { visitor } = yield* Call;
  const { accountId, guest } = yield* currentBuyer;
  return (row: { readonly account_id: string | null; readonly guest: string | null }) =>
    visitor === null ||
    (row.account_id !== null && row.account_id === accountId) ||
    (row.guest !== null && row.guest === guest);
});
