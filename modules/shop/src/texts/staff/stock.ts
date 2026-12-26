import { translation } from "@repo/definition/texts";

const en = {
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
