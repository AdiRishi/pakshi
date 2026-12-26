import type { ListWords } from "../../content/list-words.ts";
import { inLanguages } from "../../i18n/words.ts";

/** What a list of products says in place of the words for pages of the website. */
export const listWords = inLanguages<Partial<ListWords>>({
  en: {
    isOnline: "In the shop",
    onlineNone: "Nothing is in the shop yet",
    onlineNoneWhy: "Buyers see a product here once somebody publishes it.",
    draftsDoneWhy: "Every product is in the shop.",
    changedDoneWhy: "Buyers see every product as it is here.",
    new: "New product",
    none: "No products yet",
    noneWhy: "Add the first one. Nobody sees it until you publish it.",
    isOnlineUntil: (moment) => `In the shop until ${moment}`,
    isChanged: "In the shop, with changes",
    isChangedUntil: (moment) => `In the shop until ${moment}, with changes`,
    isStopped: "Couldn't be published",
    onlineSince: "In the shop since",
  },
  fr: {
    isOnline: "En vente",
    onlineNone: "Rien n'est encore en vente",
    onlineNoneWhy: "Un article est ici dès que quelqu'un le publie.",
    draftsDoneWhy: "Tous les articles sont en vente.",
    changedDoneWhy: "Les acheteurs voient chaque article comme ici.",
    new: "Nouvel article",
    none: "Aucun article pour l'instant",
    noneWhy: "Ajoutez le premier. Personne ne le voit avant que vous le publiiez.",
    isOnlineUntil: (moment) => `En vente jusqu'au ${moment}`,
    isChanged: "En vente, avec des modifications",
    isChangedUntil: (moment) => `En vente jusqu'au ${moment}, avec des modifications`,
    isStopped: "N'a pas pu être publié",
    onlineSince: "En vente depuis",
  },
});

/** The same for categories, which are pages of the website like others. */
export const categoryWords = inLanguages<Partial<ListWords>>({
  en: {
    new: "New category",
    none: "No categories yet",
    noneWhy: "Add the first one, and put products into it.",
  },
  fr: {
    new: "Nouvelle catégorie",
    none: "Aucune catégorie pour l'instant",
    noneWhy: "Ajoutez la première, et mettez-y des articles.",
  },
});

export const words = inLanguages({
  en: {
    price: "Price",
    products: "Products",
    inShop: (count: number, shown: string) => `${shown} ${count === 1 ? "product" : "products"}`,
    fromTo: (from: string, to: string) => `${from} to ${to}`,
    stock: "Stock",
    left: (count: string) => `${count} left`,
    leftNotAll: (count: string, names: readonly string[]) =>
      `${count} left, ${new Intl.ListFormat("en").format(names)} sold out`,
    leftNotMany: (count: string, sizes: string) => `${count} left, ${sizes} kinds sold out`,
    soldOut: "Sold out",
    uncounted: "Not counted",
    endless: "Never runs out",
    someSoldOut: "Something is sold out",
    atMost: (count: number) => `At most ${count} left of something`,
    notCounted: "Not counted yet",
  },
  fr: {
    price: "Prix",
    products: "Articles",
    inShop: (count, shown) => `${shown} ${count > 1 ? "articles" : "article"}`,
    fromTo: (from, to) => `De ${from} à ${to}`,
    stock: "Stock",
    left: (count) => `${count} en stock`,
    leftNotAll: (count, names) =>
      `${count} en stock, ${new Intl.ListFormat("fr").format(names)} épuisé`,
    leftNotMany: (count, sizes) => `${count} en stock, ${sizes} variantes épuisées`,
    soldOut: "Épuisé",
    uncounted: "Pas compté",
    endless: "Jamais épuisé",
    someSoldOut: "Une variante est épuisée",
    atMost: (count) => `Au plus ${count} en stock d'une variante`,
    notCounted: "Pas encore compté",
  },
});
