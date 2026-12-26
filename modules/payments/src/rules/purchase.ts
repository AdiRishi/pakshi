import type { Json } from "@repo/definition/wire";

import { covers, type Opens } from "./opens.ts";
import type { Every } from "./periods.ts";
import type { RecordName } from "./taking-over.ts";

/** What somebody buys, and what it costs. */
export interface Sale {
  readonly title: string;
  /** What the tax office calls it, for the invoice. */
  readonly taxCode: string | null;
  readonly amount: { readonly minorUnits: number; readonly currency: string };
  /** What it is made of, which adds up to the amount. Empty if the title says everything. */
  readonly lines: readonly { readonly title: string; readonly minorUnits: number }[];
  /** The ID of an order of the shop. */
  readonly goods: string | null;
  /** The name of a bill that staff wrote. */
  readonly bill: string | null;
  /** Records to save once it is paid. */
  readonly creates: readonly (RecordName & {
    readonly values: { readonly [field: string]: Json };
  })[];
  readonly opens: Opens | null;
  /** When access that was bought once ends. */
  readonly until: number | null;
  readonly every: Every | null;
  /** The number of payments that make up the whole price. `null` if it goes on until somebody stops it. */
  readonly times: number | null;
  /** What the first period costs, if that is another amount. */
  readonly first: number | null;
  /** The record that it pays for, which is there already. */
  readonly for: RecordName | null;
  /**
   * The name of a bill for that record, also of one that is paid in parts, or of a payment among those of
   * an order.
   */
  readonly once: string | null;
}

/** Somebody who buys, as well as this module can tell. */
export type Purchaser =
  | { readonly account: string }
  | { readonly guest: string }
  | { readonly email: string };

/**
 * Whether something belongs to whoever asks. The cookie of a browser can be from somebody who used it
 * before, so it says nothing about a person who is signed in, and nothing about what an account has.
 */
export const isTheirs = (
  row: { readonly accountId: string | null; readonly guest: string | null },
  { accountId, guest }: { readonly accountId: string | null; readonly guest: string | null },
) =>
  accountId === null
    ? guest !== null && row.accountId === null && row.guest === guest
    : row.accountId === accountId;

/**
 * Names a purchase, so that starting it again finds the payment that is still open. `null` if nobody
 * can say who buys. A record has one open subscription, and one open bill for each name, whole and in
 * parts, whoever pays. An order of the shop has one open payment for each name. For a gift the title and the amount are part of the thing.
 */
export function purchaseName(sale: Sale, purchaser: Purchaser | null, extension: string | null) {
  const { title, amount, goods, bill, creates, opens, until, every } = sale;
  if (bill !== null) return JSON.stringify([extension, { bill }]);
  if (goods !== null)
    return JSON.stringify([extension, { goods, ...(sale.once !== null && { once: sale.once }) }]);
  if (sale.for) {
    const { collection, id } = sale.for;
    const { once } = sale;
    const inParts = every !== null && { inParts: true };
    return JSON.stringify([
      extension,
      collection,
      id,
      once === null ? "every" : { once, ...inParts },
    ]);
  }
  if (!purchaser) return null;
  const isGift = !creates.length && !opens;
  const thing = isGift
    ? [title, amount.minorUnits, amount.currency]
    : [creates.map(({ collection, values }) => [collection, values]), opens, until];
  return JSON.stringify([extension, purchaser, every, thing]);
}

/** Whether a sale that is paid once costs nothing, or opens only what they have for good. */
export function nothingToPay(sale: Sale, owns: Opens): "free" | "owned" | null {
  if (sale.every !== null) return null;
  if (sale.amount.minorUnits === 0) return "free";
  const onlyOpens = !sale.creates.length && !sale.for && sale.opens !== null;
  return onlyOpens && covers(owns, sale.opens) ? "owned" : null;
}

/**
 * Whether an older payment for the same purchase answers a new start, so that nobody pays twice. A
 * bill has one name for good, unless all of its money went back. Each payment for an order
 * of the shop is made once, and so is a bill of staff. Anybody can give a gift again.
 */
export function answersAgain(
  payment: {
    readonly state: "open" | "waiting" | "processing" | "paid" | "closed";
    readonly amount: number;
    readonly credit: number;
    readonly refunded: number;
  },
  sale: Pick<Sale, "goods" | "bill" | "creates" | "opens" | "every" | "for">,
) {
  const { state, amount, credit, refunded } = payment;
  if (sale.goods !== null || sale.bill !== null) return state !== "open" && state !== "closed";
  if (state === "paid")
    return sale.for !== null && sale.every === null && (refunded < amount || amount + credit === 0);
  const isGift = !sale.for && !sale.creates.length && !sale.opens;
  return (state === "waiting" || state === "processing") && !isGift;
}
