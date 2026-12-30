import * as Equal from "effect/Equal";

import type { Payer, Payment } from "../books/rows.ts";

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
  billing,
  language,
}: Payment) => ({ accountId, guest, buyerEmail, buyerName, buyerPlace, billing, language });

/**
 * A payment as it is once this person has paid it. If it names nobody, it is theirs. If it names an
 * account or an address, it stays with that one, whoever pays, and they only add what was missing.
 */
export const asPaidBy = (payment: Payment, payer: Payer | null): Payment => {
  if (!payer) return payment;
  const { buyerEmail } = payment;
  const isNamed = payment.accountId !== null || buyerEmail !== null;
  const isTheirAddress = buyerEmail?.toLowerCase() === payer.email?.toLowerCase();
  // Whoever has the card has to be able to stop a plan.
  const isTheirs =
    !isNamed ||
    (payment.accountId === null &&
      ((payment.every !== null && payment.subscriptionId === null) ||
        (payer.accountId !== null && isTheirAddress)));
  return {
    ...payment,
    accountId: isTheirs ? payer.accountId : payment.accountId,
    guest: isTheirs ? payer.guest : payment.guest,
    buyerEmail: buyerEmail ?? payer.email,
    buyerName: payment.buyerName ?? payer.name,
    buyerPlace: payer.place ?? payment.buyerPlace,
    billing: payer.billing,
    language: payer.language,
    followsBrowser: false,
  };
};

type Somebody = Pick<Payer, "accountId" | "guest">;
/** Two people can have the address of a payment, and each of them pays on a page of their own. */
export const isSamePerson = (one: Somebody | null, other: Somebody) =>
  one !== null &&
  one.accountId === other.accountId &&
  (one.accountId !== null || one.guest === other.guest);

export const sameCheckoutBuyer = (one: Payer | null, other: Payer) =>
  isSamePerson(one, other) && Equal.equals(one?.billing, other.billing);
