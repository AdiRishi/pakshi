import { Accounts } from "@repo/accounts";
import { type Place, readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { records } from "@repo/data/contract";
import { readerOf } from "@repo/definition/texts";
import { isEmailAddress } from "@repo/definition/values";
import { readBusinessBuyer } from "@repo/invoices/rules";
import { ask, Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import type { Purchaser, Sale } from "../rules/purchase.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { forVisitors } from "../texts/index.ts";
import { currentPerson, personOf } from "./people.ts";
import { saleOf } from "./sale.ts";
import type { Asked } from "./terms.ts";

/** Who buys, as far as anybody knows before they pay. */
export interface KnownBuyer {
  readonly accountId: string | null;
  /** Their browser. Before they signed in, it may have started this purchase. */
  readonly guest: string | null;
  readonly email: string | null;
  readonly name: string | null;
  readonly place: Place | null;
  readonly billing: Payment["billing"];
  /** The site named this address itself, so another one means another buyer. */
  readonly emailIsGiven: boolean;
  /** Any other name is from their account. */
  readonly nameIsGiven: boolean;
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

/**
 * Whether somebody has to sign in before anybody can pay this. What a payment opens can wait for the
 * person whose address is on it, but a new plan belongs to whoever has the card, and a record gets its
 * owner when it is made.
 */
export const needsSignIn = Effect.fnUntraced(function* (payment: Payment) {
  if (payment.accountId !== null) return false;
  const canWait = payment.every === null && payment.buyerEmail !== null;
  return yield* needsAccount({ ...saleOf(payment), ...(canWait && { opens: null }) });
});

const onlyBusiness = (collection: string) =>
  new Refusal({
    code: "invalid",
    message: `${collection} has no owner, so only the business starts a payment for its records.`,
    fix: "Use site.system.payments.start, once you know that this visitor may pay for it.",
    collection,
  });

const signInFirst = new Refusal({
  code: "signed_out",
  message: "They must sign in to buy this.",
});

const cannotSignIn = Effect.fnUntraced(function* (collection: string) {
  const { name: site } = (yield* Call).release.definition;
  return yield* new Refusal({
    code: "cannot_pay",
    message: `The owner of this record can't sign in, so nobody could pay for it again and again.`,
    fix: "Add their email address in Studio under People. If only invited people can sign in, invite them too.",
    says: forVisitors.said("ownerCannotSignIn", { site }),
    collection,
  });
});

/**
 * In a page, only its owner can name a record, and nobody else learns that it exists. The business
 * starts what somebody else is to pay, and anybody can pay it at its address.
 */
const checkRecord = Effect.fnUntraced(function* (
  sale: Pick<Sale, "for" | "every">,
  accountId: string | null,
) {
  if (!sale.for) return accountId;
  const { visitor, release } = yield* Call;
  const isOwned = release.definition.collections[sale.for.collection]?.owned === true;
  // All who pay for it share one bill, or one plan, and whoever starts it first would be its buyer.
  if (visitor && !isOwned) return yield* onlyBusiness(sale.for.collection);
  // Whoever isn't signed in may be the owner, and only signing in says so.
  if (visitor && accountId === null) return yield* signInFirst;
  const found = yield* ask(records, "find", sale.for);
  const isTheirs = !found?.isOwned || visitor === null || found.accountId === accountId;
  if (!found || found.isDeleted || !isTheirs)
    return yield* new Refusal({
      code: "not_found",
      message: `${sale.for.collection} has no record with this ID.`,
      collection: sale.for.collection,
    });
  if (sale.every === null || !found.isOwned) return accountId;
  // A handler has no visitor, so the owner signs in on the payment page.
  const owner = found.accountId;
  if (visitor === null && owner !== null && !(yield* (yield* Accounts).canSignIn(owner)))
    return yield* cannotSignIn(sale.for.collection);
  return owner;
});

/** The address that the site gives, with the code of its region. */
const readGivenPlace = (given: Place) => {
  const form = placeForm(given.country, readerOf("en", {}));
  const { place, mistakes } = form ? readPlace(form, given) : { place: given, mistakes: {} };
  if (form && !mistakes.region) return Effect.succeed(place);
  const wrong = form ? `region "${given.region}"` : `country "${given.country}"`;
  return new Refusal({
    code: "invalid",
    message: `buyer.address has the ${wrong}, and there is none.`,
    fix: 'Use codes, as in { country: "IN", region: "MH" }. Leave the region out if you don\'t know it.',
  });
};

export const readBuyer = Effect.fnUntraced(function* (sale: Sale, given: Asked["buyer"]) {
  const { visitor, browser, rememberGuest } = yield* Call;
  const billing = given.billing ? readBusinessBuyer(given.billing) : null;
  if (typeof billing === "string")
    return yield* new Refusal({ code: "invalid", message: billing, fields: ["buyer.billing"] });
  const email = given.email?.trim() || null;
  const name = given.name?.trim() || null;
  if (email !== null && !isEmailAddress(email))
    return yield* new Refusal({
      code: "invalid",
      message:
        "buyer.email is no email address, so nobody could get the receipt or sign in with it.",
      fix: 'Check what somebody typed before you pass it on, as field.text({ format: "email" }) does.',
      says: forVisitors.said("emailWrong"),
      fields: ["email"],
    });
  const person = visitor ? yield* currentPerson : null;
  if (person?.email === null)
    return yield* new Refusal({
      code: "cannot_pay",
      message: "This user has no email address for receipts.",
      fix: "Ask for an email address in your app before starting a payment.",
      says: forVisitors.said("addEmail"),
    });
  if (visitor && !person && (yield* needsAccount(sale))) return yield* signInFirst;
  const accountId = yield* checkRecord(sale, person?.id ?? null);
  // Their browser finds the payment again, and nobody else's does. If the business starts it for whoever
  // is on the page, that is once they pay.
  if (browser && !person) rememberGuest();
  const owner = person ?? (accountId === null ? null : yield* personOf(accountId));
  return {
    accountId,
    guest: visitor?.guest ?? null,
    email: email ?? owner?.email ?? null,
    name: name ?? owner?.name ?? null,
    billing,
    place: given.place && (yield* readGivenPlace(given.place)),
    emailIsGiven: email !== null,
    nameIsGiven: name !== null,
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
