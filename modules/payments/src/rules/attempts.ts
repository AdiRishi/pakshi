import type { Payment } from "../books/rows.ts";

/** What was asked of a provider: a page to pay on, a charge without the buyer, or another card. */
export const attemptKinds = ["checkout", "charge", "card", "scheduled"] as const;

/**
 * How that stands. `asked`: the provider may not have heard it. `processing`: the money is on its
 * way. `late`: Pakshi gave it up already, and money can still come. `paid` and `failed` are final,
 * unless the provider says that it knows better, which makes a failed one `late`.
 */
export const attemptStates = ["asked", "open", "processing", "late", "paid", "failed"] as const;

export interface AttemptState {
  readonly kind: (typeof attemptKinds)[number];
  readonly state: (typeof attemptStates)[number];
  /** The version of the price and the thing that it was for. */
  readonly terms: string | null;
}

/** Somebody can pay it, or has. Nothing else is charged for the same thing meanwhile. */
export const payableStates = ["asked", "open", "processing"] as const;
/** Money can still come from it, so Pakshi looks at it from time to time. */
export const watchedStates = [...payableStates, "late"] as const;

/**
 * How often somebody can go to a provider for one payment within `triesWithin`. A database that was put
 * back has to work out the names of all tries that it forgot, so there can't be any number of them.
 */
export const mostTries = 12;
/** Cloudflare can't put a database back further than this. */
export const triesWithin = 30 * 86_400_000;

const isIn = (states: readonly AttemptState["state"][]) => (attempt: Pick<AttemptState, "state">) =>
  states.includes(attempt.state);
export const canBePaid = isIn(payableStates);
export const isWatched = isIn(watchedStates);

/** Whether a bank was asked for the money. Leaving a page is no failure, and it can be opened again. */
export const wasTried = ({ kind, state }: Pick<AttemptState, "kind" | "state">) =>
  kind === "charge" || state === "processing";

/** Whether money can arrive without the buyer doing anything more. */
export const isOnItsWay = ({ kind, state }: Pick<AttemptState, "kind" | "state">) =>
  state === "processing" || (kind === "charge" && state === "asked");

export function rejectionReason(
  payment: Pick<Payment, "state" | "terms">,
  attempt: Pick<AttemptState, "terms"> | undefined,
) {
  if (payment.state === "paid") return "paid_already";
  if (payment.state === "closed") return "cancelled";
  if (attempt && attempt.terms !== payment.terms) return "terms_changed";
  return null;
}

export const isExpected = (
  payment: Pick<Payment, "state" | "terms">,
  attempt: Pick<AttemptState, "terms">,
) => rejectionReason(payment, attempt) === null;
