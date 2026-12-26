import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    title: "Settings",
    pages: {
      payments: "Payments",
      invoices: "Invoices",
      delivery: "Delivery",
      emails: "Emails",
      team: "Team",
      roles: "Roles",
      activity: "Who did what",
      website: "Website",
    },

    works: (provider: string, state: string) => `${provider}: ${state}`,
    nobodyCanPay: "Nobody can pay",
    nobodyCanOrder: "Nobody can order",
    nobodyIssues: "Nobody issues them yet",
    whichNumber: "Which number comes next?",
    howMany: (people: number, invited: number) =>
      [`${people} ${people === 1 ? "person" : "people"}`, invited && `${invited} invited`]
        .filter(Boolean)
        .join(", "),
    getEmails: (names: string, count: number) =>
      `${names} ${count === 1 ? "gets" : "get"} emails about new messages and failures.`,
    andMore: (count: number) => `${count} more`,

    states: {
      ready: "Connected",
      test: "Test keys",
      missing: "Not connected yet",
      refused: "The keys don't work",
      unclear: "Not responding",
      pretend: "Only a trial",
    },
    ready: (currencies: string, provider: string) =>
      `People can pay in ${currencies}. The money goes to your own account at ${provider}.`,
    test: (_: string, provider: string) =>
      `People can try to pay, and no real money moves. For real payments, ask whoever looks after your website to put in the live keys from ${provider}.`,
    missing: (currencies: string, provider: string) =>
      `Nobody can pay in ${currencies} yet. Pakshi still needs this from your account at ${provider}:`,
    refused: (currencies: string, provider: string) =>
      `Nobody can pay in ${currencies} at the moment. Look in your account at ${provider} whether the key still exists. Then give a new one to whoever looks after your website.`,
    unclear: (_: string, provider: string) =>
      `${provider} isn't responding at the moment. Try again in a few minutes.`,
    pretend: (_: string, provider: string) =>
      `This website runs on a computer for trying things out. Nobody really pays, and nothing is sent to ${provider}.`,
    missingNext:
      "Give it to whoever looks after your website, by phone or with a password manager. Don't send it by email.",
    notices: (provider: string) =>
      `${provider} also needs to know where to tell Pakshi about payments. Give them this address:`,
    copyAddress: "Copy the address",
    said: (answer: string) => `The answer was: ${answer}`,

    activityWhy: "What your team changed, sent and downloaded",
    whoGetsEmails: "Who gets emails",
    whoGetsEmailsWhy:
      "When somebody fills in a form or something needs attention. Each person decides this in their own account.",
    yourAccount: "Your account",
    gets: "Gets emails",
    getsNone: "No emails",
    nobodyGets: "Nobody gets emails",
    nobodyGetsWhy: "New messages only show up in Studio.",

    websiteWhy:
      "This is in the code of your website. To change it, ask whoever looks after your website.",
    name: "Name",
    address: "Address",
    languages: "Languages",
    clock: "Time zone",
    currency: "Currency of the shop",
    delivers: "The shop delivers to",
  },
  fr: {
    title: "Réglages",
    pages: {
      payments: "Paiements",
      invoices: "Factures",
      delivery: "Livraison",
      emails: "E-mails",
      team: "Équipe",
      roles: "Rôles",
      activity: "Qui a fait quoi",
      website: "Site web",
    },

    works: (provider, state) => `${provider} : ${state}`,
    nobodyCanPay: "Personne ne peut payer",
    nobodyCanOrder: "Personne ne peut commander",
    nobodyIssues: "Personne ne les émet encore",
    whichNumber: "Quel numéro vient ensuite ?",
    howMany: (people, invited) =>
      [
        `${people} ${people === 1 ? "personne" : "personnes"}`,
        invited && `${invited} ${invited === 1 ? "invitation" : "invitations"}`,
      ]
        .filter(Boolean)
        .join(", "),
    getEmails: (names, count) =>
      `${names} ${count === 1 ? "reçoit" : "reçoivent"} un e-mail pour les nouveaux messages et les problèmes.`,
    andMore: (count) => `${count} de plus`,

    states: {
      ready: "Relié",
      test: "Clés d'essai",
      missing: "Pas encore relié",
      refused: "Les clés ne marchent pas",
      unclear: "Ne répond pas",
      pretend: "Seulement un essai",
    },
    ready: (currencies, provider) =>
      `On peut payer en ${currencies}. L'argent va sur votre propre compte chez ${provider}.`,
    test: (_, provider) =>
      `On peut essayer de payer, et aucun argent réel ne circule. Pour de vrais paiements, demandez à la personne qui s'occupe de votre site de mettre les clés réelles de ${provider}.`,
    missing: (currencies, provider) =>
      `Personne ne peut encore payer en ${currencies}. Il manque encore ceci de votre compte chez ${provider} :`,
    refused: (currencies, provider) =>
      `Personne ne peut payer en ${currencies} en ce moment. Vérifiez dans votre compte chez ${provider} si la clé existe encore. Donnez-en ensuite une nouvelle à la personne qui s'occupe de votre site.`,
    unclear: (_, provider) =>
      `${provider} ne répond pas en ce moment. Réessayez dans quelques minutes.`,
    pretend: (_, provider) =>
      `Ce site tourne sur un ordinateur pour des essais. Personne ne paie vraiment, et rien n'est envoyé à ${provider}.`,
    missingNext:
      "Donnez-le à la personne qui s'occupe de votre site, par téléphone ou avec un gestionnaire de mots de passe. Ne l'envoyez pas par e-mail.",
    notices: (provider) =>
      `${provider} doit aussi savoir où prévenir Pakshi des paiements. Indiquez-lui cette adresse :`,
    copyAddress: "Copier l'adresse",
    said: (answer) => `Réponse reçue : ${answer}`,

    activityWhy: "Ce que votre équipe a modifié, envoyé et téléchargé",
    whoGetsEmails: "Qui reçoit des e-mails",
    whoGetsEmailsWhy:
      "Quand quelqu'un remplit un formulaire ou que quelque chose demande votre attention. Chacun le décide dans son propre compte.",
    yourAccount: "Votre compte",
    gets: "Reçoit des e-mails",
    getsNone: "Pas d'e-mails",
    nobodyGets: "Personne ne reçoit d'e-mails",
    nobodyGetsWhy: "Les nouveaux messages s'affichent seulement dans Studio.",

    websiteWhy:
      "Ceci est dans le code de votre site. Pour le changer, demandez à la personne qui s'occupe de votre site.",
    name: "Nom",
    address: "Adresse",
    languages: "Langues",
    clock: "Fuseau horaire",
    currency: "Devise de la boutique",
    delivers: "La boutique livre en",
  },
});
