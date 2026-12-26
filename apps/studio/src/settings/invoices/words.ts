import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    title: "Invoices",
    why: "Each payment gets an invoice in this name. Invoices that exist stay as they are.",
    whyOther: "It issues the invoices for goods that it sends.",
    add: "Add another business",
    newOne: "Another business",
    next: (number: string) => `The next invoice is ${number}`,
    main: "Main",

    waiting: (count: number) =>
      count === 1
        ? "1 invoice waits for the name of your business"
        : `${count} invoices wait for the name of your business`,
    waitingWhy: "The payments arrived. Fill this in, and Pakshi issues what waits.",
    issuesNow: (count: number) =>
      count === 1
        ? "The invoice that waits is issued when you save, and then it can't change."
        : `The ${count} invoices that wait are issued when you save, and then they can't change.`,

    who: "Who issues them",
    address: "Address of the business",
    addressHint: "As it is registered. The country decides what an invoice has to say.",
    legalName: "Legal name",
    legalNameHint: "As the business is registered, such as “Millstreet Kitchen Ltd”.",
    taxNumber: "Tax number",
    taxNumberHint: (example: string | null) =>
      example === null
        ? "Leave it empty if the business has none."
        : `Such as ${example}. Leave it empty if the business has none.`,
    numberName: "What people call that number",
    otherHint: (example: string) => `The law there wants it on each invoice. Such as ${example}.`,
    footer: "Text at the end",
    footerHint: "Such as how long people can send something back.",

    numbers: "Numbers",
    numbersWhy: "They go up by one, and none is left out.",
    invoiceFormat: "Invoices begin with",
    creditFormat: "Credit notes begin with",
    formatHint: "{year} becomes the tax year.",
    longest: (count: number) => `The law there allows ${count} characters for the whole number.`,
    nextInvoice: "Next invoice",
    nextCredit: "Next credit note",
    nextHint: "Go on with the next number of the program that you used before.",
    hasBegun: "Pakshi has given some of these, so they go on by themselves.",
    willBe: (invoice: string, credit: string) =>
      `The next invoice is ${invoice}, and the next credit note ${credit}.`,
    width: "Digits",
    widthHint: "With 4 of them, the first is 0001.",
    yearStarts: "The tax year begins in",

    keeping: "Keeping",
    keepsFor: "Keep each document for",
    years: "years",
    keepsHint: (count: number) =>
      `The law there asks for ${count} years or more. After that, Pakshi deletes it.`,
    keepsUnknown:
      "Ask your accountant how long the law there wants this. After that, Pakshi deletes it.",
    isMain: "Use this business for payments",
    isMainHint: "The others are for goods that they send.",

    collects: "Where it collects tax",
    collectsWhy:
      "Each country where this business is registered for the tax. In the US, each state. Elsewhere it charges none.",
    addPlace: "Add a place",
    removePlace: "Remove",
    country: "Country",
    region: "State or region",
    wholeCountry: "All of it",
    rates: "Whose rates count there",
    theirRates: "The rates of that place",
    ownRates: (country: string) => `The rates of ${country}`,
    goodsUpTo: "Only for goods worth up to",
    goodsUpToHint: "Above it, the buyer pays the tax at the border. Empty for any amount.",
    numberThere: "Number there",
    numberThereHint: "If the business has another one there.",
    placeTwice: "This place is in the list twice.",

    preview: "How an invoice will look",
    see: "See an invoice",
    chooseCountry: "Choose the country, and an example shows here.",
    saved: "Saved",
    remove: "Remove…",
    removeTitle: (name: string) => `Remove ${name}?`,
    removeWhy: "It issues no more invoices. Those that exist stay, and so do their numbers.",
    removeLast: "Then nobody issues invoices, and those of new payments wait.",
    removeConfirm: "Remove",
    removed: (name: string) => `${name} issues no more invoices`,
  },
  fr: {
    title: "Factures",
    why: "Chaque paiement reçoit une facture à ce nom. Les factures qui existent restent comme elles sont.",
    whyOther: "Elle émet les factures des articles qu'elle envoie.",
    add: "Ajouter une autre entreprise",
    newOne: "Une autre entreprise",
    next: (number) => `La prochaine facture est ${number}`,
    main: "Principale",

    waiting: (count) =>
      count === 1
        ? "1 facture attend le nom de votre entreprise"
        : `${count} factures attendent le nom de votre entreprise`,
    waitingWhy: "Les paiements sont arrivés. Remplissez ceci, et Pakshi émet ce qui attend.",
    issuesNow: (count) =>
      count === 1
        ? "La facture qui attend est émise quand vous enregistrez, et ne change plus ensuite."
        : `Les ${count} factures qui attendent sont émises quand vous enregistrez, et ne changent plus ensuite.`,

    who: "Qui les émet",
    address: "Adresse de l'entreprise",
    addressHint: "Comme elle est enregistrée. Le pays décide de ce qu'une facture doit dire.",
    legalName: "Nom légal",
    legalNameHint: "Le nom enregistré de l'entreprise, comme « Millstreet Kitchen Ltd ».",
    taxNumber: "Numéro fiscal",
    taxNumberHint: (example) =>
      example === null
        ? "Laissez vide si l'entreprise n'en a pas."
        : `Comme ${example}. Laissez vide si l'entreprise n'en a pas.`,
    numberName: "Comment on appelle ce numéro",
    otherHint: (example) => `La loi de ce pays le veut sur chaque facture. Comme ${example}.`,
    footer: "Texte à la fin",
    footerHint: "Par exemple combien de temps on peut renvoyer quelque chose.",

    numbers: "Numéros",
    numbersWhy: "Ils augmentent de un, et aucun ne manque.",
    invoiceFormat: "Les factures commencent par",
    creditFormat: "Les avoirs commencent par",
    formatHint: "{year} devient l'année fiscale.",
    longest: (count) => `La loi de ce pays permet ${count} caractères pour le numéro entier.`,
    nextInvoice: "Prochaine facture",
    nextCredit: "Prochain avoir",
    nextHint: "Continuez avec le prochain numéro du programme que vous utilisiez avant.",
    hasBegun: "Pakshi en a déjà donné, donc ils continuent d'eux-mêmes.",
    willBe: (invoice, credit) =>
      `La prochaine facture est ${invoice}, et le prochain avoir ${credit}.`,
    width: "Chiffres",
    widthHint: "Avec 4 chiffres, le premier est 0001.",
    yearStarts: "L'année fiscale commence en",

    keeping: "Conservation",
    keepsFor: "Conserver chaque document pendant",
    years: "ans",
    keepsHint: (count) =>
      `La loi de ce pays demande ${count} ans ou plus. Ensuite, Pakshi le supprime.`,
    keepsUnknown:
      "Demandez à votre comptable combien de temps la loi de ce pays le veut. Ensuite, Pakshi le supprime.",
    isMain: "Utiliser cette entreprise pour les paiements",
    isMainHint: "Les autres sont pour les articles qu'elles envoient.",

    collects: "Où elle collecte la taxe",
    collectsWhy:
      "Chaque pays où cette entreprise est enregistrée pour la taxe. Aux États-Unis, chaque État. Ailleurs, elle n'en facture pas.",
    addPlace: "Ajouter un lieu",
    removePlace: "Retirer",
    country: "Pays",
    region: "État ou région",
    wholeCountry: "Tout le pays",
    rates: "Quels taux comptent là-bas",
    theirRates: "Les taux de ce lieu",
    ownRates: (country) => `Les taux de : ${country}`,
    goodsUpTo: "Seulement pour des articles jusqu'à",
    goodsUpToHint: "Au-delà, l'acheteur paie la taxe à la frontière. Vide pour tout montant.",
    numberThere: "Numéro là-bas",
    numberThereHint: "Si l'entreprise y a un autre numéro.",
    placeTwice: "Ce lieu est deux fois dans la liste.",

    preview: "À quoi ressemblera une facture",
    see: "Voir une facture",
    chooseCountry: "Choisissez le pays, et un exemple s'affiche ici.",
    saved: "Enregistré",
    remove: "Retirer…",
    removeTitle: (name) => `Retirer ${name} ?`,
    removeWhy:
      "Cette entreprise n'émet plus de factures. Celles qui existent restent, et leurs numéros aussi.",
    removeLast: "Ensuite, personne n'émet de factures, et celles des nouveaux paiements attendent.",
    removeConfirm: "Retirer",
    removed: (name) => `${name} n'émet plus de factures`,
  },
});
