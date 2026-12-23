import type { SaveCart } from "@pakshi/commerce";
import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import type { Client } from "pakshi";
import { z } from "zod";

import type config from "../pakshi.config";

const market = { market: "GB", currency: "GBP" } as const;

export const getCatalogue = createServerFn().handler(({ context: { site } }) =>
  site.commerce.catalogue(market),
);

export type Catalogue = NonNullable<Awaited<ReturnType<typeof getCatalogue>>>;
export type CatalogueItem = Catalogue["items"][number];

type Site = Client<typeof config>;
export type Basket = NonNullable<Awaited<ReturnType<Site["commerce"]["cart"]>>>;

/** Signing in changes the buyer, so the basket a guest filled has to move to their account. */
async function readBasket({ site, guestSite }: Record<"site" | "guestSite", Site>, cartId: string) {
  const basket = await site.commerce.cart({ cartId });
  if (basket) return basket;
  const left = await guestSite.commerce.cart({ cartId });
  // Only the guest can finish a payment they already opened.
  if (!left || left.acceptedQuoteId) return left;
  const { lines, delivery, discountCode } = left;
  await site.commerce.saveCart({
    ...market,
    cartId,
    lines,
    ...(delivery && { delivery }),
    ...(discountCode && { discountCode }),
    revision: null,
    idempotencyKey: `sign-in:${cartId}`,
  });
  return site.commerce.cart({ cartId });
}

const cartId = z.uuidv4();

export const getBasket = createServerFn({ method: "POST" })
  .validator(z.object({ cartId }))
  .handler(({ context, data }) => readBasket(context, data.cartId));

const text = z.string().trim().min(1).max(256);

export const addressFields = z.object({
  name: text,
  line1: text,
  line2: text.optional(),
  city: text,
  postalCode: text,
  country: z.string().regex(/^[A-Z]{2}$/u),
});

export type Address = z.infer<typeof addressFields>;

const basketChange = z.object({
  cartId,
  revision: z.uuidv4().nullable(),
  idempotencyKey: z.uuidv4(),
  lines: z.array(z.object({ variantId: text, quantity: z.int().min(1).max(99) })).max(100),
  delivery: z.object({ methodId: text, address: addressFields.optional() }).optional(),
  discountCode: text.optional(),
  giftCardCode: z.string().trim().min(16).max(256).nullable().optional(),
}) satisfies z.ZodType<Omit<SaveCart, keyof typeof market>>;

export type BasketChange = z.infer<typeof basketChange>;

function withAddress({ methodId, address }: NonNullable<BasketChange["delivery"]>) {
  if (!address) return { methodId };
  const { line2, ...required } = address;
  return { methodId, address: { ...required, ...(line2 && { line2 }) } };
}

/** Replies with the basket as it stands, so a tab that lost a race can catch up. */
export const saveBasket = createServerFn({ method: "POST" })
  .validator(basketChange)
  .handler(async ({ context, data }) => {
    const { delivery, discountCode, giftCardCode, ...basket } = data;
    // The shop refuses a field that is present but undefined.
    const { status } = await context.site.commerce.saveCart({
      ...basket,
      ...market,
      ...(delivery && { delivery: withAddress(delivery) }),
      ...(discountCode && { discountCode }),
      ...(giftCardCode !== undefined && { giftCardCode }),
    });
    return { status, basket: await readBasket(context, data.cartId) };
  });

export const prepareBasket = createServerFn({ method: "POST" })
  .validator(z.object({ cartId, idempotencyKey: z.uuidv4() }))
  .handler(async ({ context: { site }, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    return site.checkout.prepare(data);
  });

export type Review = Awaited<ReturnType<Site["checkout"]["prepare"]>>;
export type Quote = Extract<Review, { status: "ready" }>["quote"];
