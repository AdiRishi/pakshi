import { translation } from "@repo/definition/texts";

const en = {
  "did.pricing.save_promotion": "Saved a promotion",
  "did.pricing.archive_promotion": "Archived a promotion",
  "did.pricing.save_list": "Saved a price list",
  "did.pricing.save_market": "Saved a market",
  "did.pricing.set_prices": "Changed the price of {thing}",
  "did.shop.set_prices": "Changed the price of {thing}",
  "price.changed": "A colleague has written another price in the meantime. Look at it again.",
  "price.missing": "Write a price first.",
  "price.needed":
    "This is in the shop, so it needs a price. To stop selling it, take it out of the shop.",
  "price.ofNew": "a new product",
  "price.recommended": "Recommended price",
} as const;

const fr = translation<typeof en>()({
  "did.pricing.save_promotion": "A enregistré une promotion",
  "did.pricing.archive_promotion": "A archivé une promotion",
  "did.pricing.save_list": "A enregistré une liste de prix",
  "did.pricing.save_market": "A enregistré un marché",
  "did.pricing.set_prices": "A changé le prix de {thing}",
  "did.shop.set_prices": "A changé le prix de {thing}",
  "price.changed": "Quelqu'un a écrit un autre prix entre-temps. Vérifiez-le à nouveau.",
  "price.missing": "Écrivez d'abord un prix.",
  "price.needed":
    "Ceci est dans la boutique et a donc besoin d'un prix. Pour ne plus le vendre, retirez-le de la boutique.",
  "price.ofNew": "un nouvel article",
  "price.recommended": "Prix conseillé",
});

export const prices = { en, fr };
