import type { EditorWords } from "../../content/editor-words.ts";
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

/** The same for the page of a product. */
export const pageWords = inLanguages<Partial<EditorWords>>({
  en: {
    newIn: () => "New product",
    keptWhy: "Texts and pictures stay in the draft. Buyers see them once you publish it.",
    isOnline: "It's in the shop",
    publishWhy: "Buyers see it at once.",
  },
  fr: {
    newIn: () => "Nouvel article",
    keptWhy:
      "Les textes et les photos restent dans le brouillon. Les acheteurs les voient quand vous publiez.",
    isOnline: "C'est en vente",
    publishWhy: "Les acheteurs le voient aussitôt.",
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
    sizesAvailable: (available: string, total: string) =>
      `${available} of ${total} variants available`,
    left: (count: string) => `${count} left`,
    leftNotAll: (count: string, names: readonly string[]) =>
      `${count} left, ${new Intl.ListFormat("en").format(names)} sold out`,
    leftNotMany: (count: string, sizes: string) => `${count} left, ${sizes} kinds sold out`,
    waiting: (count: number) =>
      count === 1
        ? "One change is waiting to be saved."
        : `${count} changes are waiting to be saved.`,
    saveNumbers: "Save stock",
    savePrices: "Save prices",
    editPrices: "Edit prices",
    done: "Done",
    discardPrices: "Discard changes",
    priceHelp: "Enter moves down the column. Buyers see new prices as soon as you save them.",
    pasteProblem: "Paste one price per row, with no more rows than you can see.",
    noPrice: "No price",
    saveBoth: "Save prices and stock",
    savedFirst: (count: number) =>
      count === 1
        ? "This also saves one change to prices or stock."
        : `This also saves ${count} changes to prices or stock.`,
    countsNow:
      "Buyers see new prices and stock as soon as you save them. Other changes wait until you publish.",
    countsLater: "You can save prices and stock before you publish the product.",
    soldOut: "Sold out",
    uncounted: "Not counted",
    endless: "Never runs out",
    someSoldOut: "Something is sold out",
    runningOut: "Something is running out",
    notCounted: "Not counted yet",
  },
  fr: {
    price: "Prix",
    products: "Articles",
    inShop: (count, shown) => `${shown} ${count > 1 ? "articles" : "article"}`,
    fromTo: (from, to) => `De ${from} à ${to}`,
    stock: "Stock",
    sizesAvailable: (available, total) => `${available} variantes disponibles sur ${total}`,
    left: (count) => `${count} en stock`,
    leftNotAll: (count, names) =>
      `${count} en stock, ${new Intl.ListFormat("fr").format(names)} épuisé`,
    leftNotMany: (count, sizes) => `${count} en stock, ${sizes} variantes épuisées`,
    waiting: (count) =>
      count === 1
        ? "Une modification reste à enregistrer."
        : `${count} modifications restent à enregistrer.`,
    saveNumbers: "Enregistrer le stock",
    savePrices: "Enregistrer les prix",
    editPrices: "Modifier les prix",
    done: "Terminer",
    discardPrices: "Abandonner les modifications",
    priceHelp:
      "Entrée passe à la ligne suivante. Les acheteurs voient les nouveaux prix dès que vous les enregistrez.",
    pasteProblem: "Collez un prix par ligne, sans dépasser le nombre de lignes visibles.",
    noPrice: "Sans prix",
    saveBoth: "Enregistrer les prix et le stock",
    savedFirst: (count) =>
      count === 1
        ? "Une modification des prix ou du stock sera aussi enregistrée."
        : `${count} modifications des prix ou du stock seront aussi enregistrées.`,
    countsNow:
      "Les acheteurs voient les nouveaux prix et le stock dès que vous les enregistrez. Les autres modifications attendent la publication.",
    countsLater: "Vous pouvez enregistrer les prix et le stock avant de publier l'article.",
    soldOut: "Épuisé",
    uncounted: "Pas compté",
    endless: "Toujours disponible",
    someSoldOut: "Une variante est épuisée",
    runningOut: "Une variante est bientôt épuisée",
    notCounted: "Pas encore compté",
  },
});
