import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    title: "Business and invoices",
    why: "Each payment gets an invoice in this name. Invoices that exist stay as they are.",
    whyOther: "It issues the invoices for goods that it sends.",
    add: "Add another business",
    newOne: "Another business",
    next: (number: string) => `The next invoice is ${number}`,
    main: "Main",

    titleWhy: "Whose name and tax number stand on invoices and credit notes.",
    edit: "Edit",
    editTitle: (name: string) => `Edit ${name}`,
    issuing: "Issues invoices",
    seeInvoices: "See its invoices",
    onNew: "On new documents",
    onNewWhy: "Documents that exist keep the details that they were issued with.",
    noTaxNumber: "none",
    numbersRule: "They go up by one and none is given twice.",
    rules: "Tax and keeping",
    collectsNowhere: "No shop registrations",
    hiddenLimit: "goods limit hidden",
    noAmounts:
      "Your role hides the goods limit. Ask someone who can see amounts to edit this business.",
    upTo: (amount: string) => `goods up to ${amount}`,
    yearCount: (count: number) => (count === 1 ? "1 year" : `${count} years`),
    paymentsToo: "Used for payments",
    yes: "Yes",
    no: "No",
    beingIssued: (count: number) =>
      count === 1 ? "1 invoice is being issued" : `${count} invoices are being issued`,
    beingIssuedWhy: "They waited for this business and get the next numbers now.",
    overTime: "Details over time",
    overTimeWhy: "An invoice keeps the details that counted when the sale was made.",
    began: "Began to issue invoices",
    issuesAgain: "Issues invoices again",
    changed: (labels: readonly string[]) => `Changed: ${labels.join(", ")}`,
    beforeThat: (label: string, value: string) => `${label} was: ${value}`,
    empty: "empty",
    stopped: "Issues no more invoices",
    stoppedWhy: "Its documents stay as they are, and a credit note for one still has its name.",
    lastDetails: "Its last details",
    clashTitle: "This changed while you were editing",
    clashWhy:
      "Nothing of yours is saved yet. This is what is there now. Look at it, and then save again.",
    wasBefore: (value: string) => `You had: ${value}`,
    clashGoOn: "Go on with my changes",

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
    legalForm: "Legal form and capital",
    legalFormHint: (example: string) =>
      `One line, such as ${example}. Leave it empty if you aren't a company.`,
    taxNumber: "Tax number",
    taxNumberHint: (example: string | null, isNeeded: boolean) =>
      [
        example === null ? "" : `Such as ${example}.`,
        isNeeded
          ? "Nobody without one may charge this tax."
          : "Leave it empty if the business has none.",
      ]
        .filter(Boolean)
        .join(" "),
    numberName: "What people call that number",
    otherHint: (example: string) => `The law there wants it on each invoice. Such as ${example}.`,
    footer: "Text at the end",
    footerHint: "Such as how long people can send something back.",

    numbers: "Numbers",
    numbersWhy: "They go up by one. If you leave some out, the activity log says who did.",
    invoiceFormat: "Invoices begin with",
    creditFormat: "Credit notes begin with",
    formatHint: "{year} becomes the tax year.",
    longest: (count: number) => `The law there allows ${count} characters for the whole number.`,
    nextInvoice: "Next invoice",
    nextCredit: "Next credit note",
    nextHint: "Go on with the next number of the program that you used before.",
    onlyHigher: "You can only go higher, because buyers have the ones before.",
    willBe: (invoice: string, credit: string) =>
      `The next invoice is ${invoice}, and the next credit note ${credit}.`,
    width: "Digits",
    widthHint: "With 4 of them, the first is 0001.",
    yearStarts: "The tax year begins in",
    timeZone: "Time zone",
    timeZoneHint: "It decides which day stands on an invoice, and when a new tax year begins.",

    keeping: "Keeping",
    keepingWhy: "A change counts for new documents. Those that exist keep their time.",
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
      "List each country where the shop collects tax. If you only collect in certain states or regions, choose No and add them separately.",
    collectsAtHome: (country: string) => `Do you collect tax nationwide (${country})?`,
    addPlace: "Add a place",
    oneStopShop: "We use the one-stop shop of the EU",
    oneStopShopHint:
      "Use local rates in other EU countries. Otherwise, your home rate applies there if you collect at home. The registrations above take priority.",
    onlyFederal:
      "This is only the tax of all of Canada: GST or HST. If you are also registered in British Columbia, Manitoba, Quebec or Saskatchewan, add that province as another place.",
    unknownRates: (country: string) =>
      `Pakshi doesn't know the tax rates of ${country}. If you collect tax there, add the rates in Tax settings before taking orders.`,
    removePlace: "Remove",
    country: "Country",
    region: "State or region",
    wholeCountry: "All of it",
    rates: "Whose rates count there",
    theirRates: "The rates of that place",
    ownRates: (country: string) => `The rates of ${country}`,
    goodsUpTo: "Only for goods worth up to",
    goodsUpToHint:
      "Exclude tax and delivery. Above the limit, buyers pay tax at the border. A limit blocks orders in other currencies. Leave blank for no limit.",
    numberThere: "Number there",
    numberThereHint: "If the business has another one there.",
    placeTwice: "This place is in the list twice.",

    preview: "How an invoice will look",
    updating: "Updating preview",
    see: "See an invoice",
    enterNumbers: "Enter the next invoice and credit note numbers to see a preview.",
    chooseCountry: "Choose the country, and an example shows here.",
    saved: "Saved",
    firstWhy: (waiting: number, mayHaveForgotten: boolean) =>
      [
        mayHaveForgotten
          ? "This site was put back from a backup, so a buyer may have this number already. Begin above the last one that you gave."
          : "",
        "After that you can only go higher.",
        waiting === 1 ? "The invoice that waits is issued now, and then it can't change." : "",
        waiting > 1
          ? `The ${waiting} invoices that wait are issued now, and then they can't change.`
          : "",
      ]
        .filter(Boolean)
        .join(" "),
    firstConfirm: "Use these numbers",

    confirmTitle: "Which number comes next?",
    confirmWhy:
      "The site was put back from a backup. Pakshi knows the numbers up to that backup, and not those that buyers got since. Look at your last invoice, and write the number after it. Until then, invoices wait.",
    known: (number: string) => `Up to the backup, the next one was ${number}.`,
    confirmDone: "Invoices go on",
    confirmButton: "Go on from here",
    asksBuyers: {
      region: "The tax depends on where the buyer is, so the payment page asks for their state.",
      address:
        "The law there wants the name and the address of the buyer, so the payment page asks for them. A buyer can leave the address out.",
    },
    otherCurrency:
      "A document in another currency doesn't show the tax in the currency of this country. Some countries ask for that.",
    remove: "Remove…",
    removeTitle: (name: string) => `Remove ${name}?`,
    removeWhy: "It issues no more invoices. Those that exist stay, and so do their numbers.",
    removeLast: (hasShop: boolean) =>
      `Then nobody issues invoices, and those of new payments wait.${hasShop ? " The shop charges no tax any more." : ""}`,
    removeConfirm: "Remove",
    removed: (name: string) => `${name} issues no more invoices`,
  },
  fr: {
    title: "Entreprise et factures",
    why: "Chaque paiement reçoit une facture à ce nom. Les factures qui existent restent comme elles sont.",
    whyOther: "Elle émet les factures des articles qu'elle envoie.",
    add: "Ajouter une autre entreprise",
    newOne: "Une autre entreprise",
    next: (number) => `La prochaine facture est ${number}`,
    main: "Principale",

    titleWhy: "Le nom et le numéro fiscal qui figurent sur les factures et les avoirs.",
    edit: "Modifier",
    editTitle: (name) => `Modifier ${name}`,
    issuing: "Émet des factures",
    seeInvoices: "Voir ses factures",
    onNew: "Sur les nouveaux documents",
    onNewWhy: "Les documents qui existent gardent les informations de leur émission.",
    noTaxNumber: "aucun",
    numbersRule: "Ils augmentent de un et aucun n'est donné deux fois.",
    rules: "Taxe et conservation",
    collectsNowhere: "Aucune inscription pour la boutique",
    hiddenLimit: "limite masquée",
    noAmounts:
      "Votre rôle masque la limite des articles. Demandez à une personne qui voit les montants de modifier cette entreprise.",
    upTo: (amount) => `articles jusqu'à ${amount}`,
    yearCount: (count) => (count === 1 ? "1 an" : `${count} ans`),
    paymentsToo: "Utilisée pour les paiements",
    yes: "Oui",
    no: "Non",
    beingIssued: (count) =>
      count === 1
        ? "1 facture est en cours d'émission"
        : `${count} factures sont en cours d'émission`,
    beingIssuedWhy:
      "Elles attendaient cette entreprise et reçoivent maintenant les prochains numéros.",
    overTime: "Informations au fil du temps",
    overTimeWhy: "Une facture garde les informations qui comptaient au moment de la vente.",
    began: "A commencé à émettre des factures",
    issuesAgain: "Émet de nouveau des factures",
    changed: (labels) => `Modifié : ${labels.join(", ")}`,
    beforeThat: (label, value) => `${label}, avant : ${value}`,
    empty: "vide",
    stopped: "N'émet plus de factures",
    stoppedWhy: "Ses documents restent comme ils sont, et un avoir pour l'un d'eux porte son nom.",
    lastDetails: "Ses dernières informations",
    clashTitle: "Ceci a changé pendant que vous modifiiez",
    clashWhy:
      "Rien de vous n'est encore enregistré. Voici ce qui est là maintenant. Regardez, puis enregistrez de nouveau.",
    wasBefore: (value) => `Vous aviez : ${value}`,
    clashGoOn: "Continuer avec mes changements",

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
    legalForm: "Forme juridique et capital",
    legalFormHint: (example) =>
      `Une ligne, comme ${example}. Laissez vide si vous n'êtes pas une société.`,
    taxNumber: "Numéro fiscal",
    taxNumberHint: (example, isNeeded) =>
      [
        example === null ? "" : `Comme ${example}.`,
        isNeeded
          ? "Personne ne peut facturer cette taxe sans en avoir un."
          : "Laissez vide si l'entreprise n'en a pas.",
      ]
        .filter(Boolean)
        .join(" "),
    numberName: "Comment on appelle ce numéro",
    otherHint: (example) => `La loi de ce pays le veut sur chaque facture. Comme ${example}.`,
    footer: "Texte à la fin",
    footerHint: "Par exemple combien de temps on peut renvoyer quelque chose.",

    numbers: "Numéros",
    numbersWhy: "Ils augmentent de un. Si vous en sautez, le journal d'activité dit qui l'a fait.",
    invoiceFormat: "Les factures commencent par",
    creditFormat: "Les avoirs commencent par",
    formatHint: "{year} devient l'année fiscale.",
    longest: (count) => `La loi de ce pays permet ${count} caractères pour le numéro entier.`,
    nextInvoice: "Prochaine facture",
    nextCredit: "Prochain avoir",
    nextHint: "Continuez avec le prochain numéro du programme que vous utilisiez avant.",
    onlyHigher: "Vous ne pouvez aller que plus haut, car des acheteurs ont ceux d'avant.",
    willBe: (invoice, credit) =>
      `La prochaine facture est ${invoice}, et le prochain avoir ${credit}.`,
    width: "Chiffres",
    widthHint: "Avec 4 chiffres, le premier est 0001.",
    yearStarts: "L'année fiscale commence en",
    timeZone: "Fuseau horaire",
    timeZoneHint:
      "Il décide du jour écrit sur une facture, et du début d'une nouvelle année fiscale.",

    keeping: "Conservation",
    keepingWhy:
      "Un changement compte pour les nouveaux documents. Ceux qui existent gardent leur durée.",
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
      "Indiquez chaque pays où la boutique collecte la taxe. Si vous ne la collectez que dans certains États ou régions, choisissez Non et ajoutez-les séparément.",
    collectsAtHome: (country) => `Collectez-vous la taxe dans tout le pays (${country}) ?`,
    addPlace: "Ajouter un lieu",
    oneStopShop: "Nous utilisons le guichet unique de l'UE",
    oneStopShopHint:
      "Appliquer les taux locaux dans les autres pays de l'UE. Sinon, le taux de votre pays s'applique si vous y collectez la taxe. Les inscriptions ci-dessus restent prioritaires.",
    onlyFederal:
      "Ce n'est que la taxe de tout le Canada : TPS ou TVH. Si vous êtes aussi enregistré en Colombie-Britannique, au Manitoba, au Québec ou en Saskatchewan, ajoutez cette province comme autre lieu.",
    unknownRates: (country) =>
      `Pakshi ne connaît pas les taux de taxe de ce pays : ${country}. Si vous y collectez la taxe, ajoutez les taux dans les réglages des taxes avant de prendre des commandes.`,
    removePlace: "Retirer",
    country: "Pays",
    region: "État ou région",
    wholeCountry: "Tout le pays",
    rates: "Quels taux comptent là-bas",
    theirRates: "Les taux de ce lieu",
    ownRates: (country) => `Les taux de : ${country}`,
    goodsUpTo: "Seulement pour des articles jusqu'à",
    goodsUpToHint:
      "Hors taxe et livraison. Au-delà de la limite, les acheteurs paient la taxe à la frontière. Une limite bloque les commandes dans les autres devises. Laissez vide pour ne pas fixer de limite.",
    numberThere: "Numéro là-bas",
    numberThereHint: "Si l'entreprise y a un autre numéro.",
    placeTwice: "Ce lieu est deux fois dans la liste.",

    preview: "À quoi ressemblera une facture",
    updating: "Mise à jour de l'aperçu",
    see: "Voir une facture",
    enterNumbers: "Saisissez les prochains numéros de facture et d’avoir pour afficher un aperçu.",
    chooseCountry: "Choisissez le pays, et un exemple s'affiche ici.",
    saved: "Enregistré",
    firstWhy: (waiting, mayHaveForgotten) =>
      [
        mayHaveForgotten
          ? "Ce site vient d'une sauvegarde : un acheteur a peut-être déjà ce numéro. Commencez au-dessus du dernier que vous avez donné."
          : "",
        "Ensuite, vous ne pouvez aller que plus haut.",
        waiting === 1
          ? "La facture qui attend est émise maintenant, et ne change plus ensuite."
          : "",
        waiting > 1
          ? `Les ${waiting} factures qui attendent sont émises maintenant, et ne changent plus ensuite.`
          : "",
      ]
        .filter(Boolean)
        .join(" "),
    firstConfirm: "Utiliser ces numéros",

    confirmTitle: "Quel numéro vient ensuite ?",
    confirmWhy:
      "Le site a été remis en place à partir d'une sauvegarde. Pakshi connaît les numéros jusqu'à cette sauvegarde, et pas ceux que les acheteurs ont reçus depuis. Regardez votre dernière facture, et écrivez le numéro qui la suit. D'ici là, les factures attendent.",
    known: (number) => `Jusqu'à la sauvegarde, le prochain était ${number}.`,
    confirmDone: "Les factures continuent",
    confirmButton: "Continuer à partir d'ici",
    asksBuyers: {
      region:
        "La taxe dépend de l'endroit où se trouve l'acheteur : la page de paiement demande donc son État.",
      address:
        "La loi demande le nom et l'adresse de l'acheteur : la page de paiement les demande donc. L'acheteur peut ne pas donner son adresse.",
    },
    otherCurrency:
      "Un document dans une autre devise n'indique pas la taxe dans la devise de ce pays. Certains pays le demandent.",
    remove: "Retirer…",
    removeTitle: (name) => `Retirer ${name} ?`,
    removeWhy:
      "Cette entreprise n'émet plus de factures. Celles qui existent restent, et leurs numéros aussi.",
    removeLast: (hasShop) =>
      `Ensuite, personne n'émet de factures, et celles des nouveaux paiements attendent.${hasShop ? " La boutique ne facture plus de taxe." : ""}`,
    removeConfirm: "Retirer",
    removed: (name) => `${name} n'émet plus de factures`,
  },
});
