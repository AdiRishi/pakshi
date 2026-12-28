import { translation } from "@repo/definition/texts";

const en = {
  "delivery.steps":
    "Each step has to go further than the one before it. Only the last one can go without a limit.",
  "delivery.changed":
    "Somebody changed or deleted this delivery after you opened it. Look at what they did before you save or delete it.",
  "delivery.place": "Choose at least one place that the shop delivers to.",
  "delivery.name": "Give it a name that buyers understand.",
  "did.shop.delete_delivery": "Deleted the delivery {thing}",
  "did.shop.delete_zone": "Deleted the zone {thing}",
  "did.shop.save_delivery": "Changed the delivery {thing}",
  "did.shop.save_zone": "Changed the zone {thing}",
  "home.noDelivery": "Nobody can buy yet",
  "home.noDeliveryWhy": "The shop has products, and no price for the delivery.",
  "log.countries": "Countries",
  "log.freeFrom": "Free from",
  "log.notFor": "Not for products with these tags",
  "log.notTo": "But not to",
  "log.places": "Where it goes",
  "log.postcodes": "Postcodes",
  "log.price": "Price",
  "log.regions": "States",
  "zone.id": "Use a zone ID distinct from a country code.",
  "delivery.market": "Choose a delivery ID that belongs to this market.",
  "log.location": "Stock location",
  "delivery.location":
    "Choose an active location with an address. For collection, enable pickup there first.",
  "delivery.carrier": "Choose a delivery service with a configured courier, sender and box.",
  "zone.changed":
    "Somebody changed or deleted this zone after you opened it. Look at what they did before you save or delete it.",
  "zone.country": "Choose at least one country that the shop delivers to.",
  "zone.name": "Give it a name.",
  "zone.one": "A zone with states or postcodes has only one country.",
  "zone.postcode": "“{typed}” isn't a postcode of this country, or the beginning of one.",
  "zone.region": "This country has no such state.",
  "zone.used": "“{delivery}” goes there or leaves it out. Change that first.",
} as const;

const fr = translation<typeof en>()({
  "delivery.steps":
    "Chaque palier doit aller plus loin que le précédent. Seul le dernier peut rester sans limite.",
  "delivery.changed":
    "Quelqu'un a modifié ou supprimé cette livraison après que vous l'avez ouverte. Regardez ce qui a changé avant d'enregistrer ou de supprimer.",
  "delivery.place": "Choisissez au moins un endroit où la boutique livre.",
  "delivery.name": "Donnez-lui un nom que les acheteurs comprennent.",
  "did.shop.delete_delivery": "A supprimé la livraison {thing}",
  "did.shop.delete_zone": "A supprimé la zone {thing}",
  "did.shop.save_delivery": "A modifié la livraison {thing}",
  "did.shop.save_zone": "A modifié la zone {thing}",
  "home.noDelivery": "Personne ne peut encore acheter",
  "home.noDeliveryWhy": "La boutique a des articles, mais aucun prix de livraison.",
  "log.countries": "Pays",
  "log.freeFrom": "Gratuit à partir de",
  "log.notFor": "Pas pour les articles avec ces étiquettes",
  "log.notTo": "Mais pas vers",
  "log.places": "Où elle va",
  "log.postcodes": "Codes postaux",
  "log.price": "Prix",
  "log.regions": "Régions",
  "zone.id": "Choisissez un identifiant différent du code d’un pays.",
  "delivery.market": "Choisissez un identifiant de livraison pour ce marché.",
  "log.location": "Lieu de stockage",
  "delivery.location":
    "Choisissez un lieu actif avec une adresse. Pour le retrait, activez-le d’abord sur ce site.",
  "delivery.carrier":
    "Choisissez une livraison avec un transporteur, un expéditeur et un colis configurés.",
  "zone.changed":
    "Quelqu'un a modifié ou supprimé cette zone après que vous l'avez ouverte. Regardez ce qui a changé avant d'enregistrer ou de supprimer.",
  "zone.country": "Choisissez au moins un pays où la boutique livre.",
  "zone.name": "Donnez-lui un nom.",
  "zone.one": "Une zone avec des régions ou des codes postaux n'a qu'un seul pays.",
  "zone.postcode": "« {typed} » n'est pas un code postal de ce pays, ni le début d'un code postal.",
  "zone.region": "Ce pays n'a pas cette région.",
  "zone.used": "« {delivery} » y va ou l'exclut. Modifiez d'abord cette livraison.",
});

export const deliveries = { en, fr };
