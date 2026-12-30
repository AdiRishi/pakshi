import { Access } from "@repo/access";
import { hash } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { boughtInParts, paidByName, partsWithin } from "../books/in-parts.ts";
import type { Deal, Payer, Payment, Subscription } from "../books/rows.ts";
import { newPlanOf, runningPlansOf } from "../books/running-plans.ts";
import type { MandateMethod } from "../provider/index.ts";
import { chargesAlone, providerNameFor, Providers } from "../providers.ts";
import { opensOf } from "../rules/opens.ts";
import { isTheirs, nothingToPay } from "../rules/purchase.ts";
import { isLastPart } from "../rules/renewals.ts";
import { decide, type RecordName } from "../rules/taking-over.ts";
import { isForAnother, isSamePerson } from "../settling/whose.ts";
import { siteTimeZone } from "../site.ts";
import { saleOf } from "../starting/sale.ts";

/** A plan that the page names, without who pays for it. */
interface Named {
  readonly id: string;
  readonly title: string;
  readonly until: number;
}

/** Everything that a buyer agrees to, worked out for one moment. */
export interface Offer {
  readonly at: number;
  readonly terms: Payment["terms"];
  /** The charge that comes first, now or at `deal.starts`. */
  readonly due: number;
  readonly credit: number;
  readonly deal: Deal | null;
  readonly stops: readonly (Named & { readonly now: boolean })[];
  readonly beside: readonly Named[];
  readonly asksToStop: boolean;
  /** What they go on paying in parts, although this opens all of it. */
  readonly goesOn: readonly Subscription[];
  /** The charge after the first one. */
  readonly after: { readonly at: number; readonly amount: number } | null;
  /** Whether the provider charges the next ones by itself. */
  readonly isAutomatic: boolean;
  /** How the buyer can approve later charges with their bank, if it wants that. */
  readonly mandateMethods: readonly MandateMethod[];
  /** How long that approval lasts at most. */
  readonly mandateYears: number | null;
  /** They pay once for the plan of somebody else, and nobody keeps their card. */
  readonly isForAnother: boolean;
}

export type Shown =
  | { readonly kind: "offer"; readonly offer: Offer }
  /** Nothing is left to pay. */
  | { readonly kind: "done" }
  /** They own it already, and could stop these plans. */
  | { readonly kind: "owned"; readonly stops: readonly Named[] }
  /** They pay for it in parts already. `plan` is `null` for somebody else, who may not see it. */
  | { readonly kind: "in_parts"; readonly plan: Subscription | null };

/**
 * Works out what a payment costs and changes. The page shows it, and the server works it out again
 * for the same moment when the buyer confirms. `payer` is whoever is there. The other plans of the
 * buyer are nothing for somebody else to see or to stop.
 */
export const offerFor = Effect.fnUntraced(function* (
  payment: Payment,
  at: number,
  payer: Payer | null = null,
) {
  const forAnother = isForAnother(payment, payer);
  const provider = yield* (yield* Providers).get(yield* providerNameFor(payment.currency));
  const alone = chargesAlone(provider, { minorUnits: payment.price, currency: payment.currency });
  const isAutomatic = alone !== null;
  const once: Offer = {
    at,
    // A previous form cannot approve a different invoice. Never put company details in the page.
    terms: payment.billing
      ? yield* hash(payment.terms, JSON.stringify(payment.billing))
      : payment.terms,
    due: payment.amount,
    credit: 0,
    deal: null,
    stops: [],
    beside: [],
    asksToStop: false,
    goesOn: [],
    after: null,
    isAutomatic,
    mandateMethods: payment.every && !forAnother ? (alone?.mandateMethods ?? []) : [],
    mandateYears: alone?.mandateYears ?? null,
    isForAnother: forAnother,
  };
  const access = yield* Access;
  const { accountId, buyerEmail, every } = payment;
  const owns = accountId === null ? {} : opensOf(yield* access.forGood(accountId));
  const sale = saleOf(payment);
  const inParts = payment.subscriptionId === null ? yield* boughtInParts(accountId, sale) : null;
  const mayBeSeen = inParts && payer && isTheirs(inParts, payer) ? inParts : null;
  const goesOn =
    payment.subscriptionId === null && payer && isSamePerson(payment, payer)
      ? yield* partsWithin(accountId, payment.opens)
      : [];
  if (payment.subscriptionId === null && (yield* paidByName(sale)) !== null)
    return { kind: "done" } as const;
  if (every === null) {
    const isNothing = nothingToPay({ ...sale, creates: withValues(payment.creates) }, owns);
    if (isNothing === "owned") return { kind: "done" } as const;
    return inParts
      ? ({ kind: "in_parts", plan: mayBeSeen } as const)
      : ({ kind: "offer", offer: { ...once, goesOn } } as const);
  }
  // The next period of a plan that they have, or the first one of a plan that they agreed to.
  if (payment.subscriptionId !== null) {
    if (!payment.deal) return yield* Effect.die(new Error(`Payment ${payment.id} has no deal.`));
    // Whoever pays it here pays now, also if the plan starts later.
    const deal = { ...payment.deal, waits: false };
    if (payment.times !== null) {
      const plan = yield* (yield* Books).subscriptions.one(payment.subscriptionId);
      if (plan && isLastPart(plan))
        return {
          kind: "offer",
          offer: { ...once, deal, isAutomatic: false, mandateMethods: [] },
        } as const;
    }
    const after = { at: deal.until, amount: payment.price };
    return { kind: "offer", offer: { ...once, deal, after } } as const;
  }

  const { plans, subscriptions } = yield* runningPlansOf(
    { accountId, email: buyerEmail },
    sale.for,
    at,
  );
  const decision = decide(newPlanOf(payment, every), plans, {
    now: at,
    timeZone: yield* siteTimeZone,
    owns,
    least: provider.least(payment.currency),
  });
  const named = (id: string): Named => {
    const one = subscriptions.get(id);
    const older = plans.filter(({ renewsAs }) => renewsAs === id);
    const until = Math.max(one?.paidUntil ?? at, ...older.map(({ paid }) => paid.until));
    return { id, title: one?.title ?? "", until };
  };
  if (decision.kind === "same") return { kind: "done" } as const;
  if (decision.kind === "owned")
    return decision.stops.length && !forAnother
      ? ({ kind: "owned", stops: decision.stops.map(named) } as const)
      : ({ kind: "done" } as const);
  if (inParts) return { kind: "in_parts", plan: mayBeSeen } as const;

  const { starts, until, calendar, waits, due, credit, stops, beside, asksToStop } = decision;
  const automatic = alone !== null && ((due > 0 && !waits) || alone.savesForNothing);
  const offer: Offer = {
    ...once,
    due,
    credit,
    deal: { starts, until, calendar, waits, due, stops: [...stops], cancels: [] },
    stops: stops.map((stop) => ({
      ...named(stop.renewsAs),
      until: stop.at,
      now: !waits && stop.at <= at,
    })),
    beside: forAnother ? [] : beside.map(named),
    asksToStop,
    goesOn,
    after: { at: until, amount: payment.price },
    // With nothing to pay now, some providers can't keep a card, and the next payment needs a link.
    isAutomatic: automatic,
    mandateMethods: automatic ? once.mandateMethods : [],
  };
  return { kind: "offer", offer } as const;
});

/** Whether something is for nothing doesn't depend on what the records say. */
const withValues = (creates: readonly RecordName[]) =>
  creates.map((record) => ({ ...record, values: {} }));

/**
 * Whether only the owner of a plan can agree to this. Without money, somebody else would help nobody,
 * and the plan would begin without a card.
 */
export const needsOwner = ({ isForAnother, due, deal }: Offer) =>
  isForAnother && (due === 0 || deal?.waits === true);

/** Two offers with the same text are the same for the buyer. */
export const textOf = ({
  terms,
  due,
  credit,
  deal,
  beside,
  asksToStop,
  after,
  goesOn,
  isForAnother,
  isAutomatic,
  mandateMethods,
}: Offer) =>
  JSON.stringify([
    terms,
    due,
    credit,
    deal && [deal.starts, deal.until, deal.waits, deal.stops],
    beside.map(({ id }) => id),
    asksToStop,
    after,
    goesOn.map(({ id }) => id),
    isForAnother,
    isAutomatic,
    mandateMethods,
  ]);
