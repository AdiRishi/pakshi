import { Records } from "@repo/data";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Purchaser, Sale } from "../rules/purchase.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { currentPerson, personOf } from "./people.ts";

/** Who buys, as far as anybody knows before they pay. */
export interface KnownBuyer {
  readonly accountId: string | null;
  /** Their browser. Before they signed in, it may have started this purchase. */
  readonly guest: string | null;
  readonly email: string | null;
  readonly name: string | null;
  /** The site named this address itself, so another one means another buyer. */
  readonly emailIsGiven: boolean;
}

/** Whether only somebody with an account can buy this. */
export const needsAccount = Effect.fnUntraced(function* (
  sale: Pick<Sale, "opens" | "for" | "every"> & { readonly creates: readonly RecordName[] },
) {
  if (sale.opens) return true;
  const { collections } = (yield* Call).release.definition;
  const record = sale.every !== null && sale.for ? [sale.for] : [];
  return [...sale.creates, ...record].some(
    ({ collection }) => collections[collection]?.owned === true,
  );
});

/** Only the owner of a record can subscribe for it. Nobody else learns that it exists. */
const checkRecord = Effect.fnUntraced(function* (
  sale: Pick<Sale, "for" | "every">,
  accountId: string | null,
) {
  if (!sale.for) return accountId;
  const records = yield* Records;
  const found = yield* records.find(sale.for);
  const { visitor } = yield* Call;
  const isTheirs =
    sale.every === null || !found?.isOwned || visitor === null || found.accountId === accountId;
  if (!found || found.isDeleted || !isTheirs)
    return yield* new Refusal({
      code: "not_found",
      message: `${sale.for.collection} has no record with this ID.`,
      collection: sale.for.collection,
    });
  // A handler has no visitor, so the owner signs in on the payment page.
  return sale.every !== null && found.isOwned ? found.accountId : accountId;
});

export const readBuyer = Effect.fnUntraced(function* (
  sale: Sale,
  given: { readonly name: string | null; readonly email: string | null },
) {
  const { visitor, rememberGuest } = yield* Call;
  const person = visitor ? yield* currentPerson : null;
  if (visitor && !person && (yield* needsAccount(sale)))
    return yield* new Refusal({ code: "signed_out", message: "They must sign in to buy this." });
  const accountId = yield* checkRecord(sale, person?.id ?? null);
  // Their browser finds the payment again, and nobody else's does.
  if (visitor && !person) rememberGuest();
  const owner = person ?? (accountId === null ? null : yield* personOf(accountId));
  return {
    accountId,
    guest: visitor?.guest ?? null,
    email: given.email?.trim() || owner?.email || null,
    name: given.name?.trim() || owner?.name || null,
    emailIsGiven: Boolean(given.email?.trim()),
  } satisfies KnownBuyer;
});

/** Everything that this buyer can be known by, the surest first. */
export const purchasersOf = ({ accountId, guest, email }: KnownBuyer): readonly Purchaser[] => [
  ...(accountId === null ? [] : [{ account: accountId }]),
  ...(guest === null ? [] : [{ guest }]),
  ...(accountId === null && guest === null && email !== null
    ? [{ email: email.toLowerCase() }]
    : []),
];
