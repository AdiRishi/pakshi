import { translation } from "@repo/definition/texts";

const en = {
  "did.pricing.archive_list": "Archived the price list {thing}",
  "did.pricing.open_market": "Opened or closed the market {thing}",
  "did.pricing.save_list": "Saved the price list {thing}",
  "did.pricing.save_market": "Saved the market {thing}",
  "list.changed": "A colleague has changed or archived this price list. Look at it again.",
  "list.unpriced": "A product here has no regular price in this market yet. Set that one first.",
  "log.currency": "Currency",
  "log.isOpen": "Open to buyers",
  "market.changed": "A colleague has changed this market. Look at it again.",
  "market.invalid": "Choose a currency and at least one country.",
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
  "did.pricing.archive_list": "A archivé la liste de prix {thing}",
  "did.pricing.open_market": "A ouvert ou fermé le marché {thing}",
  "did.pricing.save_list": "A enregistré la liste de prix {thing}",
  "did.pricing.save_market": "A enregistré le marché {thing}",
  "list.changed": "Quelqu'un a modifié ou archivé cette liste de prix. Regardez-la à nouveau.",
  "list.unpriced":
    "Un article de la liste n'a pas encore de prix normal dans ce marché. Fixez-le d'abord.",
  "log.currency": "Devise",
  "log.isOpen": "Ouvert aux acheteurs",
  "market.changed": "Quelqu'un a modifié ce marché. Regardez-le à nouveau.",
  "market.invalid": "Choisissez une devise et au moins un pays.",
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
