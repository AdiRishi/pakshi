import * as Effect from "effect/Effect";

import type { Payer, Payment } from "../books/rows.ts";
import { needsAccount } from "../starting/buyer.ts";
import { saleOf } from "../starting/sale.ts";

/** Whether this person pays a month or a year of a plan that somebody else has. `payment` is `asPaidBy` them. */
export const isForAnother = (payment: Payment, payer: Payer | null) =>
  payment.every !== null && payer !== null && !isSamePerson(payment, payer);

/** What a payment says about its buyer. */
export const buyerIn = ({
  accountId,
  guest,
  buyerEmail,
  buyerName,
  buyerPlace,
  language,
}: Payment) => ({ accountId, guest, buyerEmail, buyerName, buyerPlace, language });

/**
 * A payment as it is once this person has paid it. If it names nobody, it is theirs. If it names an
 * account or an address, it stays with that one, whoever pays, and they only add what was missing.
 */
export const asPaidBy = Effect.fnUntraced(function* (payment: Payment, payer: Payer | null) {
  if (!payer) return payment;
  const { buyerEmail } = payment;
  const isNamed = payment.accountId !== null || buyerEmail !== null;
  const isTheirAddress = buyerEmail?.toLowerCase() === payer.email?.toLowerCase();
  // Only an account can have what it opens, and whoever has the card has to be able to stop a plan.
  const isTheirs =
    !isNamed ||
    (payment.accountId === null &&
      ((payment.every !== null && payment.subscriptionId === null) ||
        (payer.accountId !== null && (isTheirAddress || (yield* needsAccount(saleOf(payment)))))));
  return {
    ...payment,
    accountId: isTheirs ? payer.accountId : payment.accountId,
    guest: isTheirs ? payer.guest : payment.guest,
    buyerEmail: buyerEmail ?? payer.email,
    buyerName: payment.buyerName ?? payer.name,
    buyerPlace: payer.place ?? payment.buyerPlace,
    language: payer.language,
  } satisfies Payment;
});

type Somebody = Pick<Payer, "accountId" | "guest">;
/** Two people can have the address of a payment, and each of them pays on a page of their own. */
export const isSamePerson = (one: Somebody | null, other: Somebody) =>
  one !== null &&
  one.accountId === other.accountId &&
  (one.accountId !== null || one.guest === other.guest);
