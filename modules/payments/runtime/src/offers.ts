import type { Offer, OfferTax, Terms } from "@repo/checkout";
import { price, type Quote } from "@repo/quotes";
import { DateTime, Effect } from "effect";

import type { Passes } from "./fulfilment.js";

export interface Selection {
  readonly offer: string;
  readonly recipientId?: string;
  readonly subscriberId?: string;
  /** The first checkout ID of the pass this purchase extends. */
  readonly agreementId?: string;
}

/** Whether a saved checkout sold this same offer to these same people. */
export function sameSelection(
  { offer, recipientId, subscriberId, agreementId }: Selection,
  { quote }: Terms,
) {
  const [{ variantId, fulfilment }] = quote.lines;
  const person = quote.recipientId ?? undefined;
  return (
    offer === variantId &&
    recipientId === (fulfilment.kind === "access" ? person : undefined) &&
    subscriberId === (fulfilment.kind === "pass" ? person : undefined) &&
    agreementId === (fulfilment.kind === "pass" ? fulfilment.agreementId : undefined)
  );
}

interface Catalogue {
  readonly offers: Readonly<Record<string, Offer>>;
  readonly tax: OfferTax;
  readonly subscriptions: Passes | undefined;
}

export function offerQuotes({ offers, tax, subscriptions }: Catalogue) {
  const catalogue = new Map(Object.entries(offers));
  const rates = new Map(Object.entries(tax.rates));

  const benefit = Effect.fnUntraced(function* (
    { fulfilment: rule }: Offer,
    { recipientId, subscriberId: customerId, agreementId }: Selection,
    now: number,
  ): Effect.fn.Return<
    (Pick<Quote, "delivery" | "recipientId"> & Pick<Quote["lines"][0], "fulfilment">) | null
  > {
    switch (rule.kind) {
      case "order":
        return {
          recipientId: null,
          delivery: { kind: "collection", label: rule.collection },
          fulfilment: { kind: "physical" },
        };
      case "access":
        return recipientId ? { recipientId, delivery: null, fulfilment: rule } : null;
      case "pass": {
        if (!customerId || !subscriptions) return null;
        const { plan, resources, periodMonths } = rule;
        const startsAt =
          agreementId === undefined
            ? now
            : yield* subscriptions.renewalStart({ agreementId, customerId, plan });
        if (startsAt === null) return null;
        const end = DateTime.add(DateTime.makeUnsafe(startsAt), { months: periodMonths });
        return {
          recipientId: customerId,
          delivery: null,
          fulfilment: {
            kind: "pass",
            plan,
            resources,
            startsAt,
            endsAt: DateTime.toEpochMillis(end),
            ...(agreementId !== undefined && { agreementId }),
          },
        };
      }
    }
  });

  /** Returns null for an unknown offer, a missing person, or a pass they cannot extend. */
  return Effect.fnUntraced(function* (
    selection: Selection,
    now: number,
  ): Effect.fn.Return<Quote | null> {
    const offer = catalogue.get(selection.offer);
    const rateBps = offer && rates.get(offer.taxClass);
    if (!offer || rateBps === undefined) return null;
    const granted = yield* benefit(offer, selection, now);
    if (!granted) return null;
    const { fulfilment, ...sale } = granted;
    const { title, amount: unitPrice, currency, taxClass } = offer;
    const priced = price(
      [
        {
          variantId: selection.offer,
          quantity: 1,
          title,
          fulfilment,
          taxClass,
          rateBps,
          unitPrice,
          discount: 0,
          discountLabel: null,
        },
      ],
      { taxMode: tax.mode },
    );
    if (!priced) return null;
    const { total: amount, ...amounts } = priced;
    return { id: crypto.randomUUID(), currency, ...sale, ...amounts, giftCard: 0, amount };
  });
}
