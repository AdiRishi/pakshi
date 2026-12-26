import { translation } from "@repo/definition/texts";

const en = {
  "did.shop.change_stock": "Corrected the stock of {thing}",
  "home.count": "Stock to count",
  "home.countWhy": "Nobody can buy these until you say how many there are.",
  "log.andOthers": "{thing}, and others",
  "stock.bought":
    "Somebody bought some of these in the meantime, so fewer than none would be left. Look at the number again.",
  "home.short": "Things that are missing",
  "home.shortWhy":
    "Buyers have paid for more of these than there is. Get more, or cancel one of the orders.",
} as const;

const fr = translation<typeof en>()({
  "did.shop.change_stock": "A corrigé le stock de {thing}",
  "home.count": "Stock à compter",
  "home.countWhy": "Personne ne peut les acheter avant que vous indiquiez leur nombre.",
  "log.andOthers": "{thing}, et d'autres",
  "stock.bought":
    "Quelqu'un en a acheté entre-temps, il en resterait donc moins que zéro. Vérifiez à nouveau le nombre.",
  "home.short": "Articles qui manquent",
  "home.shortWhy":
    "Des acheteurs en ont payé plus qu'il n'y en a. Commandez-en, ou annulez une des commandes.",
});

export const stock = { en, fr };
