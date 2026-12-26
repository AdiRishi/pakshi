import { notFound } from "@tanstack/react-router";
import { action, field, query } from "pakshi";

import { site } from "./site";

export const openHome = query(async () => {
  const [{ headline }, { items }] = await Promise.all([
    site.data.home.get(),
    site.shop.products.list({ limit: 24 }),
  ]);
  return { headline, products: items };
});

export const openProduct = query({
  input: { slug: field.text() },
  run: async ({ input }) => (await site.shop.products.get(input)) ?? notFound(),
});

export const openCart = query(() => site.shop.cart.get());

export const addToCart = action({
  input: { variantId: field.text() },
  run: ({ input }) => site.shop.cart.add(input.variantId),
});

export const setQuantity = action({
  input: { lineId: field.text(), quantity: field.number({ min: 0 }) },
  run: ({ input }) => site.shop.cart.set(input.lineId, input.quantity),
});

export const applyCode = action({
  input: { code: field.text() },
  run: ({ input }) => site.shop.cart.applyCode(input.code),
});

export const checkout = action(() => site.shop.checkout({ returnTo: "/order" }));

export const openOrder = query({
  input: { order: field.text() },
  run: async ({ input }) => {
    const order = await site.shop.orders.get({ id: input.order });
    return order ? { number: order.number } : notFound();
  },
});
