import { translation } from "@repo/definition/texts";

const en = {
  "did.stock.set_warnings": "Changed {thing}",
  "stock.warnings": "low stock warnings",
  "stock.usual": "Shop default",
  "stock.email": "Low stock",
  "stock.when": "Once a day if more items are running out.",
  "stock.subject": "{site} is running low on stock",
  "stock.heading": "Stock is running low",
  "stock.opening":
    "These items have fallen below their warning levels. The numbers show how many are still free to sell.",
  "stock.open": "Open inventory",
  "stock.site": "Site name",
  "stock.more":
    "The full list is in the inventory. The rest will follow in the next email if stock is still low.",
  "stock.job": "Staff could not get the low stock email.",
  "did.stock.count": "Counted {thing}",
  "did.stock.receive": "Received {thing}",
  "did.stock.take_out": "Took {thing} out of stock",
  "home.count": "Stock to count",
  "home.countWhy": "Nobody can buy these until you say how many there are.",
  "log.andOthers": "{thing}, and others",
  "stock.gone":
    "Some of these were sent in the meantime, or there are fewer. Look at the number again.",
  "stock.changed": "A colleague has changed whether these run out. Look at the number again.",
  "stock.otherOnce": "This was saved already, with other numbers. Look at the history.",
  "stock.twice": "Two of these numbers are for the same thing. Leave one out.",
  "stock.noVariant": "No product in the shop has a variant {id}.",
  "home.short": "Things that are missing",
  "home.shortWhy":
    "Buyers have paid for more of these than there is. Get more, or cancel one of the orders.",
} as const;

const fr = translation<typeof en>()({
  "did.stock.set_warnings": "A modifié {thing}",
  "stock.warnings": "les alertes de stock",
  "stock.usual": "Seuil par défaut",
  "stock.email": "Stock faible",
  "stock.when": "Une fois par jour si de nouveaux articles passent sous leur seuil d'alerte.",
  "stock.subject": "Le stock de {site} est faible",
  "stock.heading": "Le stock est faible",
  "stock.opening":
    "Ces articles sont passés sous leur seuil d'alerte. Les nombres indiquent les quantités encore disponibles à la vente.",
  "stock.open": "Ouvrir l'inventaire",
  "stock.site": "Nom du site",
  "stock.more":
    "La liste complète figure dans l'inventaire. Les autres articles figureront dans le prochain e-mail si leur stock reste faible.",
  "stock.job": "L'équipe n'a pas pu recevoir l'alerte de stock.",
  "did.stock.count": "A compté {thing}",
  "did.stock.receive": "A reçu {thing}",
  "did.stock.take_out": "A retiré {thing} du stock",
  "home.count": "Stock à compter",
  "home.countWhy": "Personne ne peut les acheter avant que vous indiquiez leur nombre.",
  "log.andOthers": "{thing}, et d'autres",
  "stock.gone":
    "Certains ont été envoyés entre-temps, ou il y en a moins. Vérifiez à nouveau le nombre.",
  "stock.changed":
    "Un collègue a changé si ces articles s'épuisent ou non. Vérifiez à nouveau le nombre.",
  "stock.otherOnce": "C'est déjà enregistré, avec d'autres nombres. Regardez l'historique.",
  "stock.twice": "Deux de ces nombres sont pour le même article. Retirez-en un.",
  "stock.noVariant": "Aucun article de la boutique n'a de variante {id}.",
  "home.short": "Articles qui manquent",
  "home.shortWhy":
    "Des acheteurs en ont payé plus qu'il n'y en a. Commandez-en, ou annulez une des commandes.",
});

export const stock = { en, fr };
