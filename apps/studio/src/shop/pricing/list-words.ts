import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    add: "New price list",
    about: "Special prices for a group of customers, or a sale for everyone.",
    none: "No price lists yet",
    noneWhy:
      "Give wholesale buyers their own prices, or lower some prices for a weekend. Regular prices stay on each product.",
    search: "Search by name",
    nameHint: "Only your team sees it, such as “Wholesale 2027”.",
    prices: "Prices",
    variants: (count: number, shown: string) => `${shown} ${count === 1 ? "variant" : "variants"}`,
    states: { active: "Active", scheduled: "Scheduled", ended: "Ended", empty: "No prices" },
    lists: { all: "All", active: "Active", scheduled: "Scheduled", ended: "Ended" },
    noneHere: {
      active: "No list counts at the moment",
      scheduled: "No list starts later",
      ended: "No list has ended",
    },
    whoAndWhen: "Who and when",
    addProduct: "Add a product",
    addAll: "Add all products",
    noPrice: "No regular price in this market",
    noPriceYet: (title: string) =>
      `${title} has no regular price in this market yet. Set one on the product first.`,
    onlyFirst: (most: string) =>
      `A list can have ${most} prices. The other variants aren't in it, so buyers pay their regular price. Put them into another list.`,
    percent: "Percent below the regular price",
    fillEmpty: (count: number, shown: string) =>
      count === 1 ? "Set the empty price" : `Set the ${shown} empty prices`,
    setAll: (count: number, shown: string) =>
      count === 1 ? "Set the price" : `Set all ${shown} prices`,
    variant: "Variant",
    regular: "Regular price",
    price: "List price",
    priceOf: (name: string) => `List price of ${name}`,
    below: "Below regular",
    percentBelow: (percent: string) => `${percent}%`,
    notLower: "Not lower",
    remove: "Take out of the list",
    allPrices: "All",
    emptyPrices: "Without a price",
    notLowerPrices: "Not lower",
    noPrices: "Nothing in the list yet",
    noPricesWhy: "Add a product above, or all of them.",
    searchPrices: "Search in this list",
    missing: (count: number, shown: string) =>
      count === 1
        ? "One variant has no list price yet."
        : `${shown} variants have no list price yet.`,
    noneInList: "Add at least one product.",
    tooMany: (most: string) => `A list can have ${most} prices. Split it into two.`,
    notLowerNote: (count: number, shown: string) =>
      count === 1
        ? "One price isn't below the regular one, so buyers keep paying the regular price."
        : `${shown} prices aren't below the regular ones, so buyers keep paying the regular price.`,
    save: "Create price list",
    created: "The price list is there",
    saved: "Price list saved",
    archive: "Archive…",
    archiveTitle: (name: string) => `Archive ${name}?`,
    archiveWhy:
      "Buyers pay the regular prices again at once, and you can't bring the list back. Orders that are placed keep their prices.",
    archiveDo: "Archive",
    archived: (name: string) => `${name} is archived`,
    endNow: "End it now…",
    endTitle: (name: string) => `End ${name} now?`,
    endWhy: "Buyers pay the regular prices again at once. You can choose a later end again.",
    endDo: "End it",
    endedNow: (name: string) => `${name} has ended`,
    pays: "What a buyer pays",
    everyoneElse: "Everyone else",
    asOf: (moment: string) => `For one ${moment}.`,
    now: "now",
    onStart: (moment: string) => `on ${moment}`,
    fromOther: (list: string) => `The lower price comes from ${list}.`,
    order: "When offers meet",
    lowest: "If a buyer qualifies for several lists, they pay the lowest price.",
    alsoIn: (count: number, shown: string, who: string) =>
      `${shown} ${count === 1 ? "variant is" : "variants are"} in it too, for ${who}`,
    codes: "Discount codes",
    noCodes: "No code runs at the same time.",
    codesStop: (codes: readonly string[]) =>
      `${new Intl.ListFormat("en").format(codes)} ${codes.length === 1 ? "doesn't" : "don't"} work in a cart with one of these prices.`,
    codesToo: (codes: readonly string[]) =>
      `${new Intl.ListFormat("en").format(codes)} ${codes.length === 1 ? "comes" : "come"} off these prices as well.`,
  },
  fr: {
    add: "Nouvelle liste de prix",
    about: "Des prix spéciaux pour un groupe de clients, ou des soldes pour tout le monde.",
    none: "Aucune liste de prix pour l'instant",
    noneWhy:
      "Donnez leurs propres prix aux revendeurs, ou baissez des prix le temps d'un week-end. Les prix normaux restent sur chaque article.",
    search: "Chercher par nom",
    nameHint: "Seule votre équipe le voit, par exemple « Revendeurs 2027 ».",
    prices: "Prix",
    variants: (count, shown) => `${shown} ${count < 2 ? "variante" : "variantes"}`,
    states: { active: "Active", scheduled: "Prévue", ended: "Terminée", empty: "Sans prix" },
    lists: { all: "Toutes", active: "Actives", scheduled: "Prévues", ended: "Terminées" },
    noneHere: {
      active: "Aucune liste n'est active",
      scheduled: "Aucune liste n'est prévue",
      ended: "Aucune liste n'est terminée",
    },
    whoAndWhen: "Qui et quand",
    addProduct: "Ajouter un article",
    addAll: "Ajouter tous les articles",
    noPrice: "Pas de prix normal dans ce marché",
    noPriceYet: (title) =>
      `${title} n'a pas encore de prix normal dans ce marché. Fixez-le d'abord sur l'article.`,
    onlyFirst: (most) =>
      `Une liste contient au plus ${most} prix. Les autres variantes n'y sont pas, et les acheteurs paient leur prix normal. Mettez-les dans une autre liste.`,
    percent: "Pourcentage sous le prix normal",
    fillEmpty: (count, shown) =>
      count === 1 ? "Fixer le prix vide" : `Fixer les ${shown} prix vides`,
    setAll: (count, shown) => (count === 1 ? "Fixer le prix" : `Fixer les ${shown} prix`),
    variant: "Variante",
    regular: "Prix normal",
    price: "Prix de la liste",
    priceOf: (name) => `Prix de la liste pour ${name}`,
    below: "Sous le normal",
    percentBelow: (percent) => `${percent} %`,
    notLower: "Pas plus bas",
    remove: "Retirer de la liste",
    allPrices: "Tous",
    emptyPrices: "Sans prix",
    notLowerPrices: "Pas plus bas",
    noPrices: "La liste est encore vide",
    noPricesWhy: "Ajoutez un article ci-dessus, ou tous.",
    searchPrices: "Chercher dans cette liste",
    missing: (count, shown) =>
      count === 1
        ? "Une variante n'a pas encore de prix dans la liste."
        : `${shown} variantes n'ont pas encore de prix dans la liste.`,
    noneInList: "Ajoutez au moins un article.",
    tooMany: (most) => `Une liste contient au plus ${most} prix. Faites-en deux.`,
    notLowerNote: (count, shown) =>
      count === 1
        ? "Un prix n'est pas sous le prix normal, donc les acheteurs paient toujours le prix normal."
        : `${shown} prix ne sont pas sous le prix normal, donc les acheteurs paient toujours le prix normal.`,
    save: "Créer la liste de prix",
    created: "La liste de prix est créée",
    saved: "Liste de prix enregistrée",
    archive: "Archiver…",
    archiveTitle: (name) => `Archiver ${name} ?`,
    archiveWhy:
      "Les acheteurs paient aussitôt les prix normaux, et vous ne pourrez pas rétablir la liste. Les commandes déjà passées gardent leurs prix.",
    archiveDo: "Archiver",
    archived: (name) => `${name} est archivée`,
    endNow: "Terminer maintenant…",
    endTitle: (name) => `Terminer ${name} maintenant ?`,
    endWhy:
      "Les acheteurs paient aussitôt les prix normaux. Vous pourrez choisir une fin plus tardive.",
    endDo: "Terminer",
    endedNow: (name) => `${name} est terminée`,
    pays: "Ce que paie un acheteur",
    everyoneElse: "Les autres",
    asOf: (moment) => `Pour une pièce, ${moment}.`,
    now: "maintenant",
    onStart: (moment) => `le ${moment}`,
    fromOther: (list) => `Le prix plus bas vient de ${list}.`,
    order: "Quand les offres se croisent",
    lowest: "Si un acheteur a droit à plusieurs listes, il paie le prix le plus bas.",
    alsoIn: (count, shown, who) =>
      `${shown} ${count < 2 ? "variante y est" : "variantes y sont"} aussi, pour ${who}`,
    codes: "Codes de réduction",
    noCodes: "Aucun code n'est valable en même temps.",
    codesStop: (codes) =>
      `${new Intl.ListFormat("fr").format(codes)} ${codes.length === 1 ? "ne marche" : "ne marchent"} pas dans un panier avec un de ces prix.`,
    codesToo: (codes) =>
      `${new Intl.ListFormat("fr").format(codes)} ${codes.length === 1 ? "réduit" : "réduisent"} aussi ces prix.`,
  },
});
