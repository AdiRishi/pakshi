import { translation } from "@repo/definition/texts";

const en = {
  "delivery.country": "Choose at least one of the countries that the shop delivers to.",
  "delivery.name": "Give it a name that buyers understand.",
  "did.shop.delete_delivery": "Deleted the delivery {thing}",
  "did.shop.save_delivery": "Changed the delivery {thing}",
  "home.noDelivery": "Nobody can buy yet",
  "home.noDeliveryWhy": "The shop has products, and no price for the delivery.",
  "log.countries": "Countries",
  "log.freeFrom": "Free from",
  "log.price": "Price",
} as const;

const fr = translation<typeof en>()({
  "delivery.country": "Choisissez au moins un des pays où la boutique livre.",
  "delivery.name": "Donnez-lui un nom que les acheteurs comprennent.",
  "did.shop.delete_delivery": "A supprimé la livraison {thing}",
  "did.shop.save_delivery": "A modifié la livraison {thing}",
  "home.noDelivery": "Personne ne peut encore acheter",
  "home.noDeliveryWhy": "La boutique a des articles, mais aucun prix de livraison.",
  "log.countries": "Pays",
  "log.freeFrom": "Gratuit à partir de",
  "log.price": "Prix",
});

export const deliveries = { en, fr };
