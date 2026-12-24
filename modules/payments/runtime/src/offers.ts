import type { Passes } from "@pakshi/subscription-service";
import type { Offer, OfferTax, Terms } from "@repo/payments-contract";
import { price, type Contact, type Quote } from "@repo/quotes";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

export interface Selection {
  readonly offer: string;
  readonly recipientId?: string;
  readonly subscriberId?: string;
  /** The first checkout ID of the pass this purchase extends. */
  readonly agreementId?: string;
  /** What the buyer entered. Their account can change between two attempts, so it isn't compared. */
  readonly contact?: Contact;
}

/** Whether a saved checkout sold this same offer to these same people, with these details. */
export function sameSelection(
  { offer, recipientId, subscriberId, agreementId, contact }: Selection,
  { quote }: Terms,
) {
  const [{ variantId, fulfilment }] = quote.lines;
  const person = quote.recipientId ?? undefined;
  return (
    offer === variantId &&
    (contact === undefined || Equal.equals(contact, quote.contact)) &&
    recipientId === (fulfilment.kind === "access" ? person : undefined) &&
    subscriberId === (fulfilment.kind === "pass" ? person : undefined) &&
    agreementId === (fulfilment.kind === "pass" ? fulfilment.agreementId : undefined)
  );
}

interface Catalogue {
  readonly offers: Readonly<Record<string, Offer>>;
  readonly tax: OfferTax;
  readonly passes: Passes["Service"] | null;
}

export function offerQuotes({ offers, tax, passes }: Catalogue) {
  const catalogue = new Map(Object.entries(offers));
  const rates = new Map(Object.entries(tax.rates));

  const benefit = Effect.fnUntraced(function* (
    { fulfilment: rule }: Offer,
    { recipientId, subscriberId: customerId, agreementId }: Selection,
    now: number,
  ): Effect.fn.Return<
    (Pick<Quote, "delivery" | "recipientId"> & Pick<Quote["lines"][0], "fulfilment">) | null,
    Error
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
        if (!customerId || !passes) return null;
        const { plan, resources, periodMonths } = rule;
        const startsAt =
          agreementId === undefined
            ? now
            : yield* passes.renewalStart({ agreementId, customerId, plan });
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
    contact: Contact,
    now: number,
  ): Effect.fn.Return<Quote | null, Error> {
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
    return { id: crypto.randomUUID(), currency, contact, ...sale, ...amounts, giftCard: 0, amount };
  });
}
