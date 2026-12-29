import { action, field, query } from "pakshi";

import { site } from "./site";

export const countBasket = query(async () => (await site.shop.cart.get()).count);

export const openBasket = query(async () => {
  const [{ lines, total, problems }, products, { delivery }] = await Promise.all([
    site.shop.cart.get(),
    site.shop.products.all(),
    site.data.home.get(),
  ]);
  return {
    lines: lines.map((line) => {
      const piece = products.find(({ variants }) =>
        variants.some(({ id }) => id === line.variantId),
      );
      return { ...line, slug: piece?.slug, flaw: piece?.flaw };
    }),
    total,
    problems,
    delivery,
  };
});

export const putBack = action({
  input: { lineId: field.text() },
  run: ({ input }) => site.shop.cart.set(input.lineId, 0),
});

export const checkOut = action(() => site.shop.checkout.start());
