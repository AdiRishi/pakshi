import {
  checkout,
  collectAt,
  libraryPass,
  personalAccess,
  type Offer,
  type OfferTax,
  type QuoteReference,
} from "@pakshi/payments";
import { defineSite } from "pakshi";
import { createClient, issueGuest, type RuntimeBinding } from "pakshi/server";

const config = defineSite({
  modules: {
    shop: checkout({
      tax: { mode: "inclusive", rates: { standard: 2000, zero: 0 } },
      offers: {
        audio: {
          title: "Harbour Loop",
          amount: 800,
          currency: "GBP",
          taxClass: "standard",
          fulfilment: personalAccess("harbour"),
        },
        pass: {
          title: "All walks",
          amount: 1500,
          currency: "GBP",
          taxClass: "standard",
          fulfilment: libraryPass("monthly", 1, ["harbour", "canal"]),
        },
        map: {
          title: "Folded map",
          amount: 200,
          currency: "GBP",
          taxClass: "zero",
          fulfilment: collectAt("The ferry"),
        },
      },
    }),
  },
});

export async function buy(binding: RuntimeBinding, visitor: { id: string }, key: string) {
  const { shop } = createClient(config, { PAKSHI: binding }, { cookie: "session" });
  const audio = await shop.start({ offer: "audio", recipient: visitor, idempotencyKey: key });
  if (audio.status === "ready" && audio.action.kind === "hosted") return audio.action.url;
  if (audio.status === "pending") return shop.status(audio.checkoutId);
  if (audio.status === "paid") return audio.fulfilment;
  if (audio.status === "conflict") return shop.cancel({ idempotencyKey: key });
  return shop.recover({ idempotencyKey: key });
}

type Shop = ReturnType<typeof createClient<typeof config>>["shop"];

/** A shared handler can't sell the map to a recipient, because the Runtime would refuse it. */
export async function sellEither(shop: Shop, offer: "audio" | "map", recipient: { id: string }) {
  // @ts-expect-error Only the recording takes a recipient.
  await shop.start({ offer, recipient, idempotencyKey: "either" });
  return offer === "audio"
    ? shop.start({ offer, recipient, idempotencyKey: "audio" })
    : shop.start({ offer, idempotencyKey: "map" });
}

/** An annotation hides which offer needs whom, so only the correct call can be checked. */
export async function annotated(
  binding: RuntimeBinding,
  offers: Record<string, Offer>,
  tax: OfferTax,
  visitor: { id: string },
) {
  const { shop } = createClient(defineSite({ modules: { shop: checkout({ offers, tax }) } }), {
    PAKSHI: binding,
  });
  return shop.start({ offer: "audio", recipient: visitor, idempotencyKey: "annotated" });
}

export async function renew(
  shop: Shop,
  subscriber: { id: string },
  pass?: { agreementId: string },
) {
  return shop.start({
    offer: "pass",
    subscriber,
    agreementId: pass?.agreementId,
    idempotencyKey: "renewal",
  });
}

export async function offers(binding: RuntimeBinding, key: string) {
  const site = createClient(config, { PAKSHI: binding }, { guest: await issueGuest(binding) });
  await site.shop.start({ offer: "map", idempotencyKey: key });
  await site.shop.start({ offer: "pass", subscriber: { id: "walker" }, idempotencyKey: key });
  // @ts-expect-error A recording needs a recipient, even with a guest credential.
  await site.shop.start({ offer: "audio", idempotencyKey: key });
  // @ts-expect-error A subscriber must be selected separately for a library pass.
  await site.shop.start({ offer: "pass", recipient: { id: "walker" }, idempotencyKey: key });
  // @ts-expect-error The site has no offer with this name.
  await site.shop.start({ offer: "museum", idempotencyKey: key });
  // @ts-expect-error The payment amount comes from the saved offer.
  await site.shop.start({ offer: "map", amount: 1, idempotencyKey: key });
}

const map = {
  title: "Folded map",
  amount: 200,
  currency: "GBP",
  fulfilment: collectAt("The ferry"),
} as const;

export const products = checkout();

export const misspelt = checkout({
  tax: { mode: "inclusive", rates: { standard: 2000 } },
  // @ts-expect-error The site has no rate for this tax class.
  offers: { map: { ...map, taxClass: "standrad" } },
});

export const untaxed = checkout({
  // @ts-expect-error An offer needs a rate, even if it is zero.
  offers: { map: { ...map, taxClass: "standard" } },
});

export async function basket(binding: RuntimeBinding, key: string, quote: QuoteReference) {
  const site = createClient(defineSite({ modules: { shop: products } }), { PAKSHI: binding });
  // @ts-expect-error This site sells only from its Commerce catalogue.
  await site.shop.start({ offer: "map", idempotencyKey: key });
  // @ts-expect-error Only the module that priced a quote can name it.
  await site.shop.confirm({ source: "commerce", id: key });
  await site.shop.confirm(quote);
  await site.shop.cancel(quote);
  return site.shop.recover(quote);
}
