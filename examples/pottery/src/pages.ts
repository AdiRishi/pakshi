import { notFound } from "@tanstack/react-router";
import { action, field, go, query } from "pakshi";

import { site } from "./site";

export const openHome = query(async () => {
  const [home, products, { lines }] = await Promise.all([
    site.data.home.get(),
    site.shop.products.all(),
    site.shop.cart.get(),
  ]);
  const dearestFirst = products.toSorted((a, b) => b.from.minorUnits - a.from.minorUnits);
  const pieces = dearestFirst.map(({ slug, title, from, images, flaw, flawPicture, variants }) => {
    const inBasket = variants.some(({ id }) => lines.some((line) => line.variantId === id));
    return {
      slug,
      title,
      price: from.text,
      image: images[0],
      flaw,
      flawPicture,
      inBasket,
      taken: !inBasket && !variants.some((variant) => variant.inStock),
    };
  });
  return {
    home,
    pieces: [...pieces.filter((piece) => !piece.taken), ...pieces.filter((piece) => piece.taken)],
  };
});

export const openPiece = query({
  input: { slug: field.text() },
  run: async ({ input }) => {
    const [piece, { delivery }, { lines }] = await Promise.all([
      site.shop.products.get(input),
      site.data.home.get(),
      site.shop.cart.get(),
    ]);
    if (!piece) throw notFound();
    const inBasket = piece.variants.some(({ id }) => lines.some((line) => line.variantId === id));
    return { piece, delivery, inBasket };
  },
});

export const addToBasket = action({
  input: { variantId: field.text() },
  run: async ({ input }) => {
    const { lines } = await site.shop.cart.get();
    if (!lines.some((line) => line.variantId === input.variantId)) {
      await site.shop.cart.add(input.variantId);
    }
    return go("/basket");
  },
});
