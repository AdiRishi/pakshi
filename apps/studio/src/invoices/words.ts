import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    title: "Invoices",
    all: "All",
    onlyInvoices: "Invoices",
    creditNotes: "Credit notes",
    noCreditNotes: "No credit notes yet",
    noCreditNotesWhy: "One is written when money goes back.",
    invoice: "Invoice",
    creditNote: "Credit note",
    number: "Number",
    kind: "Kind",
    buyer: "Buyer",
    nobodyNamed: "No name",
    issuer: "Issued by",
    day: "Date",
    net: "Before tax",
    gross: "Total",
    search: "Number or buyer",
    thisTaxYear: "This tax year",
    late: "Sent later",
    lateWhy: "The receipt went out without it, so the buyer got it in an email of its own.",
    none: "No invoices yet",
    noneWhy: "Each payment gets one by itself, and the buyer finds it in the receipt.",
    downloadZip: "Download as ZIP",
    downloadPdf: "Download the PDF",
    seePage: "Open the page",
    seePaper: "See the buyer's copy",
    paper: "The document as the buyer sees it",
    previous: "The one before",
    next: "The next one",

    standing: {
      archiving: "Storing the copy",
      pending: "Waits for the tax office",
      unknown: "No answer from the tax office",
      rejected: "Refused by the tax office",
      ready: "Ready",
    },
    relation: (kind: "invoice" | "credit_note", corrects: string | undefined) => {
      if (kind === "credit_note") return corrects ? `Credit for ${corrects}` : "Credit note";
      return corrects ? `Takes the place of ${corrects}` : "Invoice";
    },
    status: "Status",
    held: "On hold",
    noneHeld: "Nothing is on hold",
    noneHeldWhy: "Every buyer can open their invoice.",

    issuedOn: (kind: "invoice" | "credit_note", day: string, buyer: string) =>
      `${kind === "invoice" ? "Invoice" : "Credit note"} of ${day}${buyer ? `, for ${buyer}` : ""}`,
    archivingTitle: "The copy is being stored",
    archivingWhy:
      "The buyer can open it once the copy is stored. Pakshi tries again by itself, so there is nothing to do. If it keeps failing, Home says so.",
    pendingTitle: "It isn't registered with the tax office yet",
    pendingWhy: (office: string) =>
      `The connection “${office}” sends it by itself, so there is nothing to do. The buyer can open it once it is registered.`,
    unknownTitle: "Nobody knows yet whether the tax office registered it",
    unknownWhy: (office: string, moment: string) =>
      `“${office}” got it ${moment}, and no answer has arrived. The connection asks again with the same reference. Don't register it by hand and don't issue another one, or it can count twice.`,
    rejectedTitle: "The tax office refused it",
    rejectedCorrect:
      "The buyer can't open it, and its number stays used. If it names the wrong buyer or address, issue a new one. Otherwise ask your accountant.",
    rejectedAsk:
      "The buyer can't open it, and its number stays used. Give your accountant the number and this reason.",
    rejectedReplaced: "Check the replacement invoice to see whether the buyer can open it.",

    asIssued: "As it was issued",
    billedTo: "Billed to",
    issued: "Issued",
    supplied: "Date of supply",
    place: "Place of supply",
    calculation: "Tax calculation",
    item: "Item",
    quantity: "Quantity",
    price: "Price",
    tax: "Tax",
    taxOn: (tax: string, amount: string) => `${tax} on ${amount}`,
    discount: (amount: string) => `Discount ${amount}`,
    noTax: {
      export: "No tax, export",
      not_registered: "No tax, not registered there",
      reverse_charge: "The buyer pays the tax",
      voucher: "No tax, voucher",
      exempt: "Exempt",
    },
    why: "Reason",

    credits: "Credits and corrections",
    credited: (credited: string, left: string) =>
      `${credited} is credited, and ${left} of this invoice still counts.`,
    creditedAll: "All of this invoice is credited.",
    noCredits:
      "Nothing is credited. An invoice never changes, so a refund or a correction gets a document of its own.",

    sale: "Sale",
    order: "Order",
    seeOrder: "See the order",
    orderNumber: (number: string) => `Order ${number}`,
    payment: "Payment",
    seePayment: "See the payment",
    noPayment: "Not paid online",

    issuerTerms: "Issuer at the time of the sale",
    issuerWhy: "Later changes to the business don't change this document.",
    company: "Company",
    registeredIn: "Collects tax in",
    notRegistered: "Not registered for tax there",
    ratesOf: "Tax rates of",
    openIssuer: "See the business today",

    stored: "Stored copy",
    copy: "Copy",
    isStored: "Stored",
    isStoring: "Not stored yet",
    keptUntil: "Kept until",
    buyerOpens: "Buyer can open it",
    yes: "Yes",
    notYet: "Not yet",
    no: "No",

    office: "Tax office",
    sentTo: "Sent through",
    answer: "Answer",
    answers: {
      pending: "Not sent yet",
      unknown: "None yet",
      accepted: "Registered",
      rejected: "Refused",
    },
    when: {
      pending: "Waits since",
      unknown: "Sent",
      accepted: "Registered on",
      rejected: "Refused on",
    },
    registered: "Registered as",
    reference: "Reference",
    replaced: "Replaced",
    correct: "Correct it",
    billCompany: "Bill a company",
    billCompanyTitle: (number: string) => `Which company is ${number} for?`,
    correctTitle: (number: string) => `What is right on ${number}?`,
    correctWhy:
      "A credit note takes this invoice back, and a new one takes its place, with the tax for the right place. The rate stays as it was. No money moves. Pakshi emails the documents when ready if the payment includes the buyer's email address. For subscriptions, future invoices also use the corrected buyer details.",
    companyWhy: (number: string, left: string | undefined, source: "shop" | "payments") => {
      const takesBack = `A credit note takes back ${left ? `the ${left}` : "all"} that still counts of ${number}, and a new invoice bills the company for it.`;
      const stays = `${number} itself, the tax and the place of supply stay as they are. No money moves.`;
      const others =
        source === "shop"
          ? "Nobody gets an email. The order page lists both documents when they are ready. The buyer's contact details, the delivery and the other invoices of the order don't change. If the order gets another invoice later, it uses the billing details from the checkout."
          : "The buyer's contact details don't change. If the payment has an email address, Pakshi sends the new documents there when they are ready. If it is for a subscription, new renewals are billed to the company too.";
      return `${takesBack} ${stays} ${others}`;
    },
    correctConfirm: "Issue the new invoice",
    billTo: "Who should it be billed to?",
    toPerson: "A person",
    toPersonHint: "Their address can change the tax.",
    toCompany: "A company",
    toCompanyHint: "The tax stays as it is.",
    companyName: "Legal name",
    companyAddress: "Billing address of the company",
    numberHint: (example: string | null, isNeeded: boolean) =>
      [example && `Such as ${example}.`, !isNeeded && "Leave it empty if they have none."]
        .filter(Boolean)
        .join(" "),
    numberMistakes: {
      wrong: (name: string) => `This isn't a valid ${name}. Check each character.`,
      elsewhere: (name: string) => `This ${name} belongs to another region than the address.`,
      unknown: (name: string) =>
        `${name} can't go on a new invoice for this country. Clear it to go on.`,
    },
    sameCompany: "Nothing about the company is different yet. Change what was wrong.",
    unansweredTitle: "No answer came back",
    unansweredWhy: (number: string) =>
      `The new invoice for ${number} may have been issued already. Try again to find out. Pakshi doesn't issue it twice.`,
    tryAgain: "Try again",
    alreadyCorrected: (number: string) => `${number} has already been corrected`,
    openReplacement: (number: string) => `Open invoice ${number}`,
    corrected: (number: string) => `${number} is issued`,
    wasCorrected: (name: string) => `${name} has corrected this already`,
    wasCorrectedWhy: "This is the invoice that counts now.",
    where: "Where is the buyer?",
    region: "State",
    regionWhy: "The tax depends on it.",
    address: "Address of the buyer",
    withheld: "Their address isn't known",
    reason: "What was wrong?",
    reasonHint: "It is kept with the new documents, but not printed on them.",
  },
  fr: {
    title: "Factures",
    all: "Tous",
    onlyInvoices: "Factures",
    creditNotes: "Avoirs",
    noCreditNotes: "Aucun avoir pour le moment",
    noCreditNotesWhy: "Un avoir s'écrit quand de l'argent est remboursé.",
    invoice: "Facture",
    creditNote: "Avoir",
    number: "Numéro",
    kind: "Type",
    buyer: "Acheteur",
    nobodyNamed: "Sans nom",
    issuer: "Émis par",
    day: "Date",
    net: "Hors taxe",
    gross: "Total",
    search: "Numéro ou acheteur",
    thisTaxYear: "Cette année fiscale",
    late: "Envoyée plus tard",
    lateWhy: "Le reçu est parti sans elle, donc l'acheteur l'a reçue dans un e-mail à part.",
    none: "Aucune facture pour le moment",
    noneWhy:
      "Chaque paiement en reçoit une automatiquement, et l'acheteur la trouve dans son reçu.",
    downloadZip: "Télécharger en ZIP",
    downloadPdf: "Télécharger le PDF",
    seePage: "Ouvrir la page",
    seePaper: "Voir la copie de l'acheteur",
    paper: "Le document comme l'acheteur le voit",
    previous: "Le précédent",
    next: "Le suivant",

    standing: {
      archiving: "Copie en cours d'archivage",
      pending: "Attend l'administration fiscale",
      unknown: "Pas de réponse de l'administration fiscale",
      rejected: "Refusé par l'administration fiscale",
      ready: "Prêt",
    },
    relation: (kind, corrects) => {
      if (kind === "credit_note") return corrects ? `Avoir pour ${corrects}` : "Avoir";
      return corrects ? `Remplace ${corrects}` : "Facture";
    },
    status: "Statut",
    held: "En attente",
    noneHeld: "Rien n'est en attente",
    noneHeldWhy: "Chaque acheteur peut ouvrir sa facture.",

    issuedOn: (kind, day, buyer) =>
      `${kind === "invoice" ? "Facture" : "Avoir"} du ${day}${buyer ? `, pour ${buyer}` : ""}`,
    archivingTitle: "La copie est en cours d'archivage",
    archivingWhy:
      "L'acheteur pourra l'ouvrir quand la copie sera archivée. Pakshi réessaie de lui-même, donc il n'y a rien à faire. Si cela échoue encore, l'accueil le dit.",
    pendingTitle: "L'administration fiscale ne l'a pas encore enregistré",
    pendingWhy: (office) =>
      `La connexion « ${office} » l'envoie d'elle-même, donc il n'y a rien à faire. L'acheteur pourra l'ouvrir une fois l'enregistrement fait.`,
    unknownTitle: "Personne ne sait encore si l'administration fiscale l'a enregistré",
    unknownWhy: (office, moment) =>
      `« ${office} » l'a reçu ${moment}, et aucune réponse n'est arrivée. La connexion redemande avec la même référence. Ne l'enregistrez pas à la main et n'en émettez pas un autre, sinon il peut compter deux fois.`,
    rejectedTitle: "L'administration fiscale l'a refusé",
    rejectedCorrect:
      "L'acheteur ne peut pas l'ouvrir, et son numéro reste utilisé. Si l'acheteur ou son adresse n'est pas juste, émettez une nouvelle facture. Sinon, demandez à votre comptable.",
    rejectedAsk:
      "L'acheteur ne peut pas l'ouvrir, et son numéro reste utilisé. Donnez le numéro et cette raison à votre comptable.",
    rejectedReplaced:
      "Consultez la facture de remplacement pour savoir si l'acheteur peut l'ouvrir.",

    asIssued: "Tel qu'il a été émis",
    billedTo: "Facturé à",
    issued: "Émis le",
    supplied: "Date de livraison",
    place: "Lieu de livraison",
    calculation: "Calcul de la taxe",
    item: "Article",
    quantity: "Quantité",
    price: "Prix",
    tax: "Taxe",
    taxOn: (tax, amount) => `${tax} sur ${amount}`,
    discount: (amount) => `Remise ${amount}`,
    noTax: {
      export: "Sans taxe, exportation",
      not_registered: "Sans taxe, pas d'enregistrement là-bas",
      reverse_charge: "L'acheteur paie la taxe",
      voucher: "Sans taxe, bon d'achat",
      exempt: "Exonéré",
    },
    why: "Raison",

    credits: "Avoirs et corrections",
    credited: (credited, left) =>
      `${credited} font l'objet d'un avoir, et ${left} de cette facture comptent encore.`,
    creditedAll: "Toute cette facture fait l'objet d'un avoir.",
    noCredits:
      "Aucun avoir. Une facture ne change jamais, donc un remboursement ou une correction reçoit son propre document.",

    sale: "Vente",
    order: "Commande",
    seeOrder: "Voir la commande",
    orderNumber: (number) => `Commande ${number}`,
    payment: "Paiement",
    seePayment: "Voir le paiement",
    noPayment: "Pas payée en ligne",

    issuerTerms: "Émetteur au moment de la vente",
    issuerWhy: "Les changements faits depuis à l'entreprise ne modifient pas ce document.",
    company: "Entreprise",
    registeredIn: "Collecte la taxe en",
    notRegistered: "Pas enregistrée pour la taxe là-bas",
    ratesOf: "Taux de taxe du",
    openIssuer: "Voir l'entreprise aujourd'hui",

    stored: "Copie archivée",
    copy: "Copie",
    isStored: "Archivée",
    isStoring: "Pas encore archivée",
    keptUntil: "Conservée jusqu'au",
    buyerOpens: "L'acheteur peut l'ouvrir",
    yes: "Oui",
    notYet: "Pas encore",
    no: "Non",

    office: "Administration fiscale",
    sentTo: "Envoyé par",
    answer: "Réponse",
    answers: {
      pending: "Pas encore envoyé",
      unknown: "Aucune pour le moment",
      accepted: "Enregistré",
      rejected: "Refusé",
    },
    when: {
      pending: "Attend depuis",
      unknown: "Envoyé",
      accepted: "Enregistré le",
      rejected: "Refusé le",
    },
    registered: "Enregistré sous le numéro",
    reference: "Référence",
    replaced: "Remplacée",
    correct: "La corriger",
    billCompany: "Facturer une entreprise",
    billCompanyTitle: (number) => `Pour quelle entreprise est ${number} ?`,
    correctTitle: (number: string) => `Qu'est-ce qui est juste sur ${number} ?`,
    correctWhy:
      "Un avoir annule cette facture, et une nouvelle la remplace, avec la taxe du bon endroit. Le taux ne change pas. Aucun argent ne bouge. Si le paiement indique l'adresse e-mail de l'acheteur, Pakshi lui envoie les documents dès qu'ils sont prêts. Pour un abonnement, les prochaines factures reprennent aussi les coordonnées corrigées de l'acheteur.",
    companyWhy: (number, left, source) => {
      const takesBack = `Un avoir annule ${left ? `les ${left} de ${number} qui comptent encore` : `tout ce qui compte encore de ${number}`}, et une nouvelle facture de ce montant est établie au nom de l'entreprise.`;
      const stays = `${number} elle-même, la taxe et le lieu de livraison ne changent pas. Aucun argent ne bouge.`;
      const others =
        source === "shop"
          ? "Personne ne reçoit d'e-mail. La page de la commande affiche les deux documents dès qu'ils sont prêts. Les coordonnées de l'acheteur, la livraison et les autres factures de la commande ne changent pas. Si la commande reçoit une autre facture plus tard, celle-ci reprend les coordonnées de facturation données au paiement."
          : "Les coordonnées de l'acheteur ne changent pas. Si le paiement indique une adresse e-mail, Pakshi y envoie les nouveaux documents dès qu'ils sont prêts. S'il s'agit d'un abonnement, les nouveaux renouvellements sont aussi facturés à l'entreprise.";
      return `${takesBack} ${stays} ${others}`;
    },
    correctConfirm: "Émettre la nouvelle facture",
    billTo: "À qui faut-il la facturer ?",
    toPerson: "À un particulier",
    toPersonHint: "Son adresse peut changer la taxe.",
    toCompany: "À une entreprise",
    toCompanyHint: "La taxe ne change pas.",
    companyName: "Raison sociale",
    companyAddress: "Adresse de facturation de l'entreprise",
    numberHint: (example, isNeeded) =>
      [example && `Par exemple ${example}.`, !isNeeded && "Laissez vide si elle n'en a pas."]
        .filter(Boolean)
        .join(" "),
    numberMistakes: {
      wrong: (name) => `Ce numéro (${name}) n'est pas valable. Vérifiez chaque caractère.`,
      elsewhere: (name) => `Ce numéro (${name}) est celui d'une autre région que l'adresse.`,
      unknown: (name) =>
        `Une nouvelle facture pour ce pays ne peut pas porter de numéro ${name}. Videz ce champ pour continuer.`,
    },
    sameCompany: "Rien n'a changé pour l'entreprise. Corrigez ce qui n'était pas juste.",
    unansweredTitle: "Aucune réponse n'est arrivée",
    unansweredWhy: (number) =>
      `La nouvelle facture qui remplace ${number} est peut-être déjà émise. Réessayez pour le savoir. Pakshi ne l'émet pas deux fois.`,
    tryAgain: "Réessayer",
    alreadyCorrected: (number: string) => `La facture ${number} a déjà été corrigée`,
    openReplacement: (number: string) => `Ouvrir la facture ${number}`,
    corrected: (number: string) => `${number} est émise`,
    wasCorrected: (name: string) => `${name} a déjà corrigé cette facture`,
    wasCorrectedWhy: "Voici celle qui compte maintenant.",
    where: "Où se trouve l'acheteur ?",
    region: "État",
    regionWhy: "La taxe en dépend.",
    address: "Adresse de l'acheteur",
    withheld: "Son adresse n'est pas connue",
    reason: "Qu'est-ce qui n'était pas juste ?",
    reasonHint: "Elle est conservée avec les nouveaux documents, sans y être imprimée.",
  },
});
