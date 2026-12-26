import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    title: "Delivery",
    add: "New way of delivery",
    none: "Nobody can order yet",
    noneWhy: "Say how orders reach your buyers, and what that costs. Then they can order.",
    missing: (countries: string) =>
      `Nobody in ${countries} can have anything sent, because no delivery goes there.`,
    goesTo: (places: string, without: string) =>
      without ? `${places}, but not ${without}` : places,
    free: "Free",
    freeFrom: (amount: string) => `Free from ${amount}`,
    collected: "Buyers come for it",

    keepsPrice: "Orders that are there keep the price that their buyer paid.",
    how: "How it reaches the buyer",
    weSend: "We send it",
    theyCollect: "They come for it",
    inLanguage: (label: string, language: string) => `${label} (${language})`,
    name: "Name",
    nameHint: "Such as “Royal Mail Tracked 48”.",
    nameHintCollect: "Such as “Collect at the workshop”.",
    howLong: "How long it takes",
    howLongHint: "Such as “Two to three days”.",
    where: "Where and when",
    whereHint: "Such as “12 Mill Street, Thursday to Saturday”.",
    places: "Where it goes",
    placesHint: "For a part of a country, make a zone first.",
    nowhere: "Choose at least one of them.",
    except: "But not to",
    exceptHint: "Buyers there can't choose this delivery.",

    zones: "Zones",
    zonesWhy:
      "A zone is a part of a country, or several countries together. Use it for a delivery that costs something else there, or that doesn't go there.",
    addZone: "New zone",
    zoneNameHint: "Only your team sees it. Such as “Highlands and islands”.",
    countries: "Countries",
    regionsHint: "Everybody in these states is in the zone.",
    postcodesHint: (example: string) =>
      `One on each line. The beginning of a postcode is enough. For several in a row, write the first and the last: ${example}.`,
    allOfIt: (country: string) =>
      `If you fill in nothing more, the zone is the whole country: ${country}.`,
    zoneDone: "Zone saved",
    zoneNote: "It counts for every delivery that names this zone.",
    deleteZoneWhy: "A zone that a delivery still names can't be deleted.",
    postcodeCount: (count: string) => `Postcodes: ${count}`,
    pricedBy: "What the price depends on",
    byKind: {
      order: "One price for every order",
      weight: "The weight of the order",
      value: "What the things cost",
    },
    steps: "Prices",
    stepsHint: {
      weight:
        "Leave the last weight empty if its price is for everything heavier. If it has a limit, no heavier order can have this delivery.",
      value:
        "Leave the last amount empty if its price is for everything above. If it has a limit, no order above it can have this delivery.",
    },
    upTo: "Up to",
    addStep: "Add a price",
    removeStep: "Remove this price",
    goUp: "Each limit has to be higher than the one before it.",
    onlyLast: "Only the last one can stay empty.",
    gramsWithout: "A thing without a weight counts as",
    gramsWithoutHint:
      "Write the weight of a product on its page, so that nobody pays too much or too little.",
    from: (amount: string) => `from ${amount}`,
    notFor: "Not for products with these tags",
    notForHint:
      "With commas between them, such as: fuel, glass. An order with one of them can't have this delivery.",
    tagged: (tag: string, count: number, written: string) => {
      if (count === 0) return `No product has the tag “${tag}”.`;
      return count === 1
        ? `One product has the tag “${tag}”.`
        : `${written} products have the tag “${tag}”.`;
    },
    price: "Price",
    priceHint: "0 if it's free.",
    freeFromLabel: "Free from",
    freeFromHint: "For orders of this much or more.",
    done: "Delivery saved",
    delete: "Delete",
    deleteTitle: (name: string) => `Delete “${name}”?`,
    deleteWhy: "Nobody can choose it any more. Orders that are there stay as they are.",
    deleted: (name: string) => `“${name}” is deleted`,
  },
  fr: {
    title: "Livraison",
    add: "Nouveau mode de livraison",
    none: "Personne ne peut encore commander",
    noneWhy:
      "Indiquez comment les commandes arrivent chez vos acheteurs, et ce que cela coûte. Ils pourront alors commander.",
    missing: (countries) =>
      `Aucune livraison ne va dans ces pays, personne ne peut donc y commander : ${countries}.`,
    goesTo: (places, without) => (without ? `${places}, sauf ${without}` : places),
    free: "Gratuit",
    freeFrom: (amount) => `Gratuit dès ${amount}`,
    collected: "Les acheteurs viennent chercher la commande",

    keepsPrice: "Les commandes existantes gardent le prix que leur acheteur a payé.",
    how: "Comment la commande arrive chez l'acheteur",
    weSend: "Nous l'envoyons",
    theyCollect: "L'acheteur vient la chercher",
    inLanguage: (label, language) => `${label} (${language})`,
    name: "Nom",
    nameHint: "Par exemple « Colissimo ».",
    nameHintCollect: "Par exemple « Retrait à l'atelier ».",
    howLong: "Combien de temps cela prend",
    howLongHint: "Par exemple « Deux à trois jours ».",
    where: "Où et quand",
    whereHint: "Par exemple « 12 rue du Moulin, du jeudi au samedi ».",
    places: "Où elle va",
    placesHint: "Pour une partie d'un pays, créez d'abord une zone.",
    nowhere: "Choisissez-en au moins un.",
    except: "Mais pas vers",
    exceptHint: "Les acheteurs qui y habitent ne peuvent pas choisir cette livraison.",

    zones: "Zones",
    zonesWhy:
      "Une zone est une partie d'un pays, ou plusieurs pays ensemble. Elle sert quand une livraison y coûte un autre prix, ou n'y va pas.",
    addZone: "Nouvelle zone",
    zoneNameHint: "Seule votre équipe le voit. Par exemple « Corse ».",
    countries: "Pays",
    regionsHint: "Toutes les adresses de ces régions sont dans la zone.",
    postcodesHint: (example) =>
      `Un par ligne. Le début d'un code postal suffit. Pour plusieurs codes qui se suivent, écrivez le premier et le dernier : ${example}.`,
    allOfIt: (country) =>
      `Si vous n'indiquez rien de plus, la zone couvre tout le pays : ${country}.`,
    zoneDone: "Zone enregistrée",
    zoneNote: "Cela compte pour chaque livraison qui nomme cette zone.",
    deleteZoneWhy: "Une zone qu'une livraison nomme encore ne peut pas être supprimée.",
    postcodeCount: (count) => `Codes postaux : ${count}`,
    pricedBy: "De quoi dépend le prix",
    byKind: {
      order: "Un seul prix pour toutes les commandes",
      weight: "Le poids de la commande",
      value: "Le prix des articles",
    },
    steps: "Prix",
    stepsHint: {
      weight:
        "Laissez le dernier poids vide si son prix vaut pour tout ce qui est plus lourd. S'il y a une limite, aucune commande plus lourde ne peut avoir cette livraison.",
      value:
        "Laissez le dernier montant vide si son prix vaut pour tout ce qui est au-dessus. S'il y a une limite, aucune commande plus chère ne peut avoir cette livraison.",
    },
    upTo: "Jusqu'à",
    addStep: "Ajouter un prix",
    removeStep: "Retirer ce prix",
    goUp: "Chaque limite doit être plus haute que la précédente.",
    onlyLast: "Seule la dernière peut rester vide.",
    gramsWithout: "Un article sans poids compte pour",
    gramsWithoutHint:
      "Indiquez le poids d'un article sur sa page, pour que personne ne paie trop ou trop peu.",
    from: (amount) => `dès ${amount}`,
    notFor: "Pas pour les articles avec ces étiquettes",
    notForHint:
      "Séparées par des virgules, par exemple : essence, verre. Une commande qui en contient un ne peut pas avoir cette livraison.",
    tagged: (tag, count, written) => {
      if (count === 0) return `Aucun article n'a l'étiquette « ${tag} ».`;
      return count === 1
        ? `Un article a l'étiquette « ${tag} ».`
        : `${written} articles ont l'étiquette « ${tag} ».`;
    },
    price: "Prix",
    priceHint: "0 si c'est gratuit.",
    freeFromLabel: "Gratuite dès",
    freeFromHint: "Pour les commandes de ce montant ou plus.",
    done: "Livraison enregistrée",
    delete: "Supprimer",
    deleteTitle: (name) => `Supprimer « ${name} » ?`,
    deleteWhy:
      "Personne ne peut plus la choisir. Les commandes existantes restent comme elles sont.",
    deleted: (name) => `« ${name} » est supprimé`,
  },
});
