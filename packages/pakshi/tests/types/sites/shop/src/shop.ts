import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { site } from "./site";

export const openHome = createServerFn().handler(async () => {
  const [{ headline }, { items }] = await Promise.all([
    site.data.home.get(),
    site.shop.products.list({ limit: 24 }),
  ]);
  return { headline, products: items };
});

export const openProduct = createServerFn()
  .validator(z.object({ slug: z.string() }))
  .handler(async ({ data }) => {
    const product = await site.shop.products.get({ slug: data.slug });
    if (!product) throw notFound();
    return product;
  });

export const openCart = createServerFn().handler(() => site.shop.cart.get());

export const addToCart = createServerFn({ method: "POST" })
  .validator(z.object({ variantId: z.string() }))
  .handler(({ data }) => site.shop.cart.add(data.variantId));

export const setQuantity = createServerFn({ method: "POST" })
  .validator(z.object({ lineId: z.string(), quantity: z.number() }))
  .handler(({ data }) => site.shop.cart.set(data.lineId, data.quantity));

export const applyCode = createServerFn({ method: "POST" })
  .validator(z.object({ code: z.string() }))
  .handler(({ data }) => site.shop.cart.applyCode(data.code));

export const checkout = createServerFn({ method: "POST" }).handler(async () => {
  const { url } = await site.shop.checkout({ returnTo: "/order" });
  throw redirect({ href: url });
});

export const openOrder = createServerFn()
  .validator(z.object({ order: z.string() }))
  .handler(async ({ data }) => {
    const order = await site.shop.orders.get({ id: data.order });
    if (!order) throw notFound();
    return { number: order.number };
  });
