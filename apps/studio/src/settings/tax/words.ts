import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    title: "Tax",
    prices: "The prices in the shop include the tax. It is worked out for each order.",
    none: "The shop charges no tax",
    noneWhy:
      "That is right as long as your business isn't registered for a tax such as VAT or GST. Once it is, write down where, and the shop works out the tax of each order.",
    writeBusiness: "Write down your business",
    choosePlaces: "Say where you are registered",
    changePlaces: "Change the places",
    exempt: "No tax",
    joined: (one: string, other: string) => `${one} + ${other}`,
    upTo: (cheap: string, amount: string, usual: string) =>
      `${cheap} up to ${amount} a piece, ${usual} above`,
    someLimit: "a limit",
    noAmounts:
      "This rate has a limit in an amount, and your role doesn't show amounts. Ask somebody who sees them to change it.",
    nobodySaid: "No rate yet",
    nothingSold: "Nobody can buy there until you write the rate that most goods have.",
    pakshis: "Pakshi's rate",
    pakshisFrom: (day: string) => `Pakshi's rate since ${day}`,
    yours: (day: string) => `Your rate since ${day}`,
    laterRate: (rate: string, day: string) => `${rate} from ${day}`,
    addKind: "Another kind of goods",
    kinds: "Kinds of goods",
    kindsWhy:
      "Everything else has the rate of most goods. Pakshi knows a lower rate only if it holds for all goods of a kind, so not for food. You can write one yourself, and then choose that kind on a product, under Tax and delivery.",
    onProducts: (count: number) => (count === 1 ? "1 product" : `${count} products`),
    onNone: "No product has it yet",
    writeRate: "Write the rate",
    withoutTax: (countries: string) =>
      `Buyers in these countries pay no tax, because your business isn't registered there: ${countries}. Ask your accountant whether it has to be.`,
    limitElsewhere: (kind: string, currency: string) =>
      `${kind}: buyers who pay in ${currency} can't order these. The lower rate has its limit in another currency, so the shop can't work out their tax. Write a rate without that limit, or with a limit in ${currency}.`,
    likeMost: "Like most goods",
    onlyFederal:
      "These are the taxes of all of Canada, GST and HST. For the tax of a province such as Quebec, add the province to the places.",
    sources: "Where Pakshi's rates come from",
    sourcesWhy:
      "Please check them with your accountant. A rate that you write here counts instead.",
    checkedOn: (day: string) => `Compared on ${day}`,

    kindIn: (kind: string, place: string) => `${kind} in ${place}`,
    newKind: (place: string) => `Another kind of goods in ${place}`,
    kind: "Kind of goods",
    kindHint: "Such as “Food”. Write “Delivery” if the delivery isn't taxed like the goods.",
    rates: "Its rates",
    now: "Now",
    later: "Later",
    until: (day: string) => `Until ${day}`,
    since: (from: string, until: string) => `${from} to ${until}`,
    ended: "Rates that have ended",
    endedWhy: "Orders from those days keep them.",
    atOnce: "It counts at once, for new orders only.",
    startsLater: (day: string, now: string) =>
      `Up to that day, new orders have ${now}. From ${day} on, they have this one.`,
    startsLaterAlone: (day: string) => `Nothing changes before ${day}.`,
    replaces: (rate: string) => `It replaces ${rate}, which starts on the same day.`,
    onlyBefore: (rate: string) =>
      `${rate} has started since, so new orders go on with that one. Choose a later day to change them.`,
    example: (price: string, tax: string) =>
      `Of a price of ${price}, ${tax} is tax. The buyer still pays ${price}.`,
    limitCurrency: "Currency of the limit",
    limitOnly: (currency: string, others: string) =>
      `The limit is in ${currency}. Buyers who pay in ${others} can't order these goods then.`,
    newRate: "Another rate",
    firstRate: "Its rate",
    newRateWhy: "Orders that are there keep the tax that they were made with.",
    from: "From",
    howMuch: "How they are taxed",
    taxed: "With a rate",
    isExempt: "Not at all, because they are exempt",
    name: "Name of the tax",
    nameHint: "As invoices call it.",
    percent: "Rate",
    percentHint: "0 for zero-rated goods.",
    second: "Add a second tax",
    secondWhy: "For places with two, such as Quebec.",
    takeSecond: "Leave the second tax out",
    hasLimit: "Cheap pieces have a lower rate",
    limit: "Up to this price a piece",
    limitHint: "Without the tax.",
    lower: "Lower rate",
    save: "Save rate",
    saved: "Rate saved",
    takeAway: "Take away",
    takeAwayTitle: (rate: string) => `Take away ${rate}?`,
    backToPakshis: (rate: string) => `Then Pakshi's rate counts again: ${rate}.`,
    backToBefore: "Then the rate before it goes on.",
    backToUsual: "Then these goods have the rate of most goods.",
    backToNone: "Then there is no rate, and nobody can buy there.",
    takenAway: "The rate is gone",

    calculators: "Tax calculator for each country",
    calculatorsWhy:
      "Pakshi works out the tax with the rates in Studio. A tax calculator in your website can do it instead.",
    pakshi: "Pakshi",
    pakshiHint: "The default. It uses the rates in Studio.",
    notCollected: "You collect no tax there, so nothing uses this calculator.",
    usePakshi: "Use Pakshi",
    change: "Change",
    calculatorIn: (country: string) => `Tax in ${country}`,
    calculatorInWhy:
      "The change counts at once for new orders. Orders that are there keep the tax that they were made with.",
    whoWorksItOut: "Who works out the tax",
    saveCalculator: "Save",
    calculatorSaved: (country: string) => `Saved for ${country}`,
    removedCalculator: (id: string) => `Removed calculator (${id})`,
    calculatorHints: {
      test: "It has test keys, so its tax may be wrong.",
      missing: "It isn't connected yet. Nobody there can order until it is.",
      refused: "Its keys don't work. Nobody there can order until they do.",
      unclear: "It isn't responding at the moment. Buyers there may not be able to order.",
    },
    cannotOrder: (countries: string) => `Buyers can't order in ${countries}`,
    mayNotOrder: (countries: string) => `Buyers may not be able to order in ${countries}`,
    testTax: (countries: string) => `Test keys work out the tax in ${countries}`,
    calculatorTroubles: {
      test: (calculator: string) =>
        `The tax from ${calculator} may be wrong. Ask whoever looks after your website to put in the live keys.`,
      missing: (calculator: string) =>
        `${calculator} works out the tax there and isn't connected yet. Connect it, or choose Pakshi instead.`,
      refused: (calculator: string) =>
        `${calculator} works out the tax there and its keys don't work. Replace them, or choose Pakshi instead.`,
      unclear: (calculator: string) =>
        `${calculator} works out the tax there and isn't responding. Try again in a few minutes, or choose Pakshi instead.`,
      removed: (id: string) =>
        `The tax calculator “${id}” is no longer part of your website. Choose Pakshi or another calculator instead.`,
    },
    openConnections: "See the connection",
    byCalculator: (calculator: string, country: string) =>
      `${calculator} works out the tax for buyers in ${country}. The rates here don't count for them.`,
  },
  fr: {
    title: "Taxes",
    prices: "Les prix de la boutique comprennent la taxe. Elle est calculée pour chaque commande.",
    none: "La boutique ne facture aucune taxe",
    noneWhy:
      "C'est correct tant que votre entreprise n'est pas enregistrée pour une taxe comme la TVA. Dès qu'elle l'est, indiquez où, et la boutique calcule la taxe de chaque commande.",
    writeBusiness: "Décrire votre entreprise",
    choosePlaces: "Indiquer où vous êtes enregistré",
    changePlaces: "Modifier les lieux",
    exempt: "Sans taxe",
    joined: (one, other) => `${one} + ${other}`,
    upTo: (cheap, amount, usual) => `${cheap} jusqu'à ${amount} la pièce, ${usual} au-delà`,
    someLimit: "une limite",
    noAmounts:
      "Ce taux a une limite en montant, et votre rôle ne montre pas les montants. Demandez à une personne qui les voit de le changer.",
    nobodySaid: "Pas encore de taux",
    nothingSold:
      "Personne ne peut y acheter tant que vous n'avez pas écrit le taux de la plupart des articles.",
    pakshis: "Taux de Pakshi",
    pakshisFrom: (day) => `Taux de Pakshi depuis le ${day}`,
    yours: (day) => `Votre taux depuis le ${day}`,
    laterRate: (rate, day) => `${rate} à partir du ${day}`,
    addKind: "Autre type d'article",
    kinds: "Types d'articles",
    kindsWhy:
      "Tout le reste a le taux de la plupart des articles. Pakshi ne connaît un taux réduit que s'il vaut pour tous les articles d'un type, donc pas pour l'alimentation. Vous pouvez en écrire un vous-même, puis choisir ce type sur un article, sous Taxe et livraison.",
    onProducts: (count) => (count === 1 ? "1 article" : `${count} articles`),
    onNone: "Aucun article ne l'a encore",
    writeRate: "Écrire le taux",
    withoutTax: (countries) =>
      `Les acheteurs de ces pays ne paient aucune taxe, car votre entreprise n'y est pas enregistrée : ${countries}. Demandez à votre comptable si elle doit l'être.`,
    limitElsewhere: (kind, currency) =>
      `${kind} : les acheteurs qui paient en ${currency} ne peuvent pas les commander. La limite du taux réduit est dans une autre devise, la boutique ne peut donc pas calculer leur taxe. Écrivez un taux sans cette limite, ou avec une limite en ${currency}.`,
    likeMost: "Comme la plupart des articles",
    onlyFederal:
      "Ce sont les taxes de tout le Canada, TPS et TVH. Pour la taxe d'une province comme le Québec, ajoutez la province aux lieux.",
    sources: "D'où viennent les taux de Pakshi",
    sourcesWhy:
      "Vérifiez-les avec votre comptable. Un taux que vous écrivez ici s'applique à leur place.",
    checkedOn: (day) => `Comparé le ${day}`,

    kindIn: (kind, place) => `${kind}, ${place}`,
    newKind: (place) => `Autre type d'article, ${place}`,
    kind: "Type d'article",
    kindHint:
      "Par exemple « Alimentation ». Écrivez « Livraison » si la livraison n'est pas taxée comme les articles.",
    rates: "Ses taux",
    now: "Maintenant",
    later: "Plus tard",
    until: (day) => `Jusqu'au ${day}`,
    since: (from, until) => `Du ${from} au ${until}`,
    ended: "Taux qui ont pris fin",
    endedWhy: "Les commandes de ces jours-là les gardent.",
    atOnce: "Il s'applique tout de suite, aux nouvelles commandes seulement.",
    startsLater: (day, now) =>
      `Jusqu'à ce jour, les nouvelles commandes ont ${now}. À partir du ${day}, elles ont celui-ci.`,
    startsLaterAlone: (day) => `Rien ne change avant le ${day}.`,
    replaces: (rate) => `Il remplace ${rate}, qui commence le même jour.`,
    onlyBefore: (rate) =>
      `${rate} a commencé depuis, et les nouvelles commandes le gardent. Choisissez un jour plus tard pour les changer.`,
    example: (price, tax) =>
      `Sur un prix de ${price}, ${tax} sont la taxe. L'acheteur paie toujours ${price}.`,
    limitCurrency: "Devise de la limite",
    limitOnly: (currency, others) =>
      `La limite est en ${currency}. Les acheteurs qui paient en ${others} ne peuvent alors pas commander ces articles.`,
    newRate: "Autre taux",
    firstRate: "Son taux",
    newRateWhy: "Les commandes existantes gardent la taxe avec laquelle elles ont été passées.",
    from: "À partir du",
    howMuch: "Comment ils sont taxés",
    taxed: "Avec un taux",
    isExempt: "Pas du tout, car ils sont exonérés",
    name: "Nom de la taxe",
    nameHint: "Comme sur les factures.",
    percent: "Taux",
    percentHint: "0 pour les articles à taux zéro.",
    second: "Ajouter une deuxième taxe",
    secondWhy: "Pour les lieux qui en ont deux, comme le Québec.",
    takeSecond: "Enlever la deuxième taxe",
    hasLimit: "Les pièces peu chères ont un taux réduit",
    limit: "Jusqu'à ce prix par pièce",
    limitHint: "Sans la taxe.",
    lower: "Taux réduit",
    save: "Enregistrer le taux",
    saved: "Taux enregistré",
    takeAway: "Retirer",
    takeAwayTitle: (rate) => `Retirer ${rate} ?`,
    backToPakshis: (rate) => `Le taux de Pakshi s'applique alors de nouveau : ${rate}.`,
    backToBefore: "Le taux précédent s'applique alors de nouveau.",
    backToUsual: "Ces articles ont alors le taux de la plupart des articles.",
    backToNone: "Il n'y a alors plus de taux, et personne ne peut y acheter.",
    takenAway: "Le taux est retiré",

    calculators: "Calculateur de taxes pour chaque pays",
    calculatorsWhy:
      "Pakshi calcule la taxe avec les taux de Studio. Un calculateur de taxes de votre site peut le faire à sa place.",
    pakshi: "Pakshi",
    pakshiHint: "Le choix par défaut. Pakshi utilise les taux de Studio.",
    notCollected: "Vous n'y percevez aucune taxe, rien n'utilise donc ce calculateur.",
    usePakshi: "Utiliser Pakshi",
    change: "Modifier",
    calculatorIn: (country) => `Taxe : ${country}`,
    calculatorInWhy:
      "Le changement s'applique tout de suite aux nouvelles commandes. Les commandes existantes gardent la taxe avec laquelle elles ont été passées.",
    whoWorksItOut: "Qui calcule la taxe",
    saveCalculator: "Enregistrer",
    calculatorSaved: (country) => `Enregistré pour ce pays : ${country}`,
    removedCalculator: (id) => `Calculateur retiré (${id})`,
    calculatorHints: {
      test: "Il a des clés d'essai, sa taxe peut donc être fausse.",
      missing: "Il n'est pas encore relié. D'ici là, personne ne peut y commander.",
      refused: "Ses clés ne marchent pas. D'ici là, personne ne peut y commander.",
      unclear: "Il ne répond pas en ce moment. Les acheteurs ne peuvent peut-être pas y commander.",
    },
    cannotOrder: (countries) => `Commandes impossibles : ${countries}`,
    mayNotOrder: (countries) => `Commandes peut-être impossibles : ${countries}`,
    testTax: (countries) => `Taxe calculée avec des clés d'essai : ${countries}`,
    calculatorTroubles: {
      test: (calculator) =>
        `La taxe de ${calculator} peut être fausse. Demandez à la personne qui s'occupe de votre site de mettre les clés réelles.`,
      missing: (calculator) =>
        `${calculator} calcule la taxe et n'est pas encore relié. Reliez-le, ou choisissez Pakshi à la place.`,
      refused: (calculator) =>
        `${calculator} calcule la taxe et ses clés ne marchent pas. Remplacez-les, ou choisissez Pakshi à la place.`,
      unclear: (calculator) =>
        `${calculator} calcule la taxe et ne répond pas. Réessayez dans quelques minutes, ou choisissez Pakshi à la place.`,
      removed: (id) =>
        `Le calculateur de taxes « ${id} » ne fait plus partie de votre site. Choisissez Pakshi ou un autre calculateur.`,
    },
    openConnections: "Voir la connexion",
    byCalculator: (calculator, country) =>
      `${calculator} calcule la taxe des acheteurs de ce pays : ${country}. Les taux d'ici ne comptent pas pour eux.`,
  },
});
