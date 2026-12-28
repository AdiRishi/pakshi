import { inside } from "../content/list-words.ts";
import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    title: "Settings",
    pages: {
      connections: "Connections",
      apps: "Other apps",
      languages: "Languages",
      invoices: "Business and invoices",
      delivery: "Delivery",
      ways: "Ways to pay",
      tax: "Tax",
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
      `Pakshi simulates payments. Nobody is charged and ${provider} receives no payment details.`,
    missingNext:
      "Give it to whoever looks after your website, by phone or with a password manager. Don't send it by email.",
    notices: (provider: string) =>
      `${provider} also needs to know where to tell Pakshi about payments. Give them this address:`,
    copyAddress: "Copy the address",
    said: (answer: string) => `The answer was: ${answer}`,

    courier: {
      ready: (courier: string) =>
        `Your team can book parcels at ${courier} and print their labels.`,
      test: (courier: string) =>
        `${courier} has a test key. Ask whoever manages the site to set a live key before booking parcels.`,
      missing: (courier: string) =>
        `Nobody can book a parcel yet. Pakshi still needs this from your account at ${courier}:`,
      refused: (courier: string) =>
        `Nobody can book a parcel at the moment. Look in your account at ${courier} whether the key still exists. Then give a new one to whoever looks after your website.`,
      unclear: (courier: string) =>
        `${courier} isn't responding at the moment. Until it does, your team can send parcels another way.`,
      pretend: (courier: string) =>
        `Pakshi simulates shipping. No parcels are booked with ${courier}.`,
    },
    courierNotices: (courier: string) =>
      `${courier} can tell Pakshi at once where a parcel is. Give it this address:`,

    hasFailed: (count: number) => (count === 1 ? "Something failed" : `${count} things failed`),
    failed: "What failed",
    failedWhy: "Work that Pakshi has given up, for you to try again or to leave.",
    nothingFailed: "Nothing. Everything went through.",
    sendsNone: "Sends no emails",
    sendsNoneWhy:
      "Nobody gets a receipt or a code by email. To change that, ask whoever looks after your website for an address to send from.",
    emailStates: {
      ready: "Connected",
      unverified: "Not verified yet",
      refused: "The last email wasn't accepted",
      uncertain: "The last email wasn't confirmed",
      unused: "Nothing has been sent from this address yet",
      missing: "Not connected yet",
      pretend: "Only a trial",
    },
    sends: {
      ready: (address: string) => `Emails come from ${address}.`,
      unverified: (address: string) =>
        `Nobody gets emails from ${address} yet, because its domain isn't verified. Ask whoever looks after your website to do that.`,
      refused: (address: string) =>
        `“What failed” below says who didn't get it, and why. To see whether emails from ${address} work otherwise, send yourself one.`,
      uncertain: (address: string) =>
        `The email service didn't say whether it took the last email from ${address}. It may have arrived, so check before anybody sends it again.`,
      unused: (address: string) =>
        `They would come from ${address}. Send yourself one to see whether it arrives.`,
      missing: (address: string) =>
        `Nobody gets emails from ${address} yet. Ask whoever looks after your website to deploy it again.`,
      pretend: () => "Emails go only to the test inbox.",
    },
    tryEmail: "Send me one",
    isTried: "It's on its way to you",
    lastSent: (moment: string) => `The last one went out ${moment}.`,

    firstLanguage: "The first language of your website",
    missingIn: (language: string) => `Missing in ${language}`,
    notThere: (count: number, shown: string) =>
      `${shown} ${count === 1 ? "isn't" : "aren't"} translated`,
    allThere: "Everything that is online is there in this language.",
    languagesWhy:
      "Your website has these languages in its code. To add one, ask whoever looks after your website.",
    tax: "Tax",
    taxIs: (name: string, percent: string) => `${name}, ${percent}. It's in every price.`,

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
      connections: "Connexions",
      apps: "Autres applications",
      languages: "Langues",
      invoices: "Entreprise et factures",
      delivery: "Livraison",
      ways: "Moyens de paiement",
      tax: "Taxes",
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
      `Pakshi simule les paiements. Aucun montant n'est débité et ${provider} ne reçoit aucune donnée de paiement.`,
    missingNext:
      "Donnez-le à la personne qui s'occupe de votre site, par téléphone ou avec un gestionnaire de mots de passe. Ne l'envoyez pas par e-mail.",
    notices: (provider) =>
      `${provider} doit aussi savoir où prévenir Pakshi des paiements. Indiquez-lui cette adresse :`,
    copyAddress: "Copier l'adresse",
    said: (answer) => `Réponse reçue : ${answer}`,

    courier: {
      ready: (courier) =>
        `Votre équipe peut réserver des colis chez ${courier} et imprimer leurs étiquettes.`,
      test: (courier) =>
        `Le site utilise une clé de test pour ${courier}. Demandez à la personne qui gère le site de renseigner une clé de production avant de réserver des colis.`,
      missing: (courier) =>
        `Personne ne peut encore réserver de colis. Il manque ceci, à trouver dans votre compte ${courier} :`,
      refused: (courier) =>
        `Personne ne peut réserver de colis pour le moment. Regardez dans votre compte ${courier} si la clé existe encore. Donnez-en ensuite une nouvelle à la personne qui s'occupe de votre site.`,
      unclear: (courier) =>
        `${courier} ne répond pas pour le moment. D'ici là, votre équipe peut envoyer les colis autrement.`,
      pretend: (courier) =>
        `Pakshi simule les envois. Aucune expédition n'est réservée auprès de ${courier}.`,
    },
    courierNotices: (courier) =>
      `${courier} peut dire aussitôt à Pakshi où se trouve un colis. Donnez-lui cette adresse :`,

    hasFailed: (count) => (count === 1 ? "Un échec" : `${count} échecs`),
    failed: "Ce qui a échoué",
    failedWhy: "Ce que Pakshi a abandonné. Vous pouvez réessayer ou laisser.",
    nothingFailed: "Rien. Tout est passé.",
    sendsNone: "N'envoie pas d'e-mails",
    sendsNoneWhy:
      "Personne ne reçoit de reçu ni de code par e-mail. Pour changer cela, demandez une adresse d'envoi à la personne qui s'occupe de votre site.",
    emailStates: {
      ready: "Relié",
      unverified: "Pas encore vérifié",
      refused: "Le dernier e-mail n'a pas été accepté",
      uncertain: "Le dernier e-mail n'a pas été confirmé",
      unused: "Rien n'a encore été envoyé de cette adresse",
      missing: "Pas encore relié",
      pretend: "Seulement un essai",
    },
    sends: {
      ready: (address) => `Les e-mails partent de ${address}.`,
      unverified: (address) =>
        `Personne ne reçoit encore d'e-mails de ${address}, car son domaine n'est pas vérifié. Demandez-le à la personne qui s'occupe de votre site.`,
      refused: (address) =>
        `« Ce qui a échoué », plus bas, dit qui ne l'a pas reçu et pourquoi. Pour voir si les e-mails de ${address} partent par ailleurs, envoyez-vous-en un.`,
      uncertain: (address) =>
        `Le service d'e-mail n'a pas dit s'il a pris le dernier e-mail de ${address}. Il est peut-être arrivé : vérifiez avant que quelqu'un ne le renvoie.`,
      unused: (address) =>
        `Ils partiraient de ${address}. Envoyez-vous-en un pour voir s'il arrive.`,
      missing: (address) =>
        `Personne ne reçoit encore d'e-mails de ${address}. Demandez à la personne qui s'occupe de votre site de le déployer à nouveau.`,
      pretend: () => "Les e-mails arrivent uniquement dans la boîte de réception de test.",
    },
    tryEmail: "M'en envoyer un",
    isTried: "Il est en route vers vous",
    lastSent: (moment) => `Dernier envoi : ${moment}.`,

    firstLanguage: "La première langue de votre site",
    missingIn: (language) => `Manque en ${inside(language)}`,
    notThere: (count, shown) =>
      `${shown} ${count === 1 ? "n'est pas traduit" : "ne sont pas traduits"}`,
    allThere: "Tout ce qui est en ligne existe dans cette langue.",
    languagesWhy:
      "Les langues de votre site sont dans son code. Pour en ajouter une, demandez à la personne qui s'occupe de votre site.",
    tax: "Taxe",
    taxIs: (name, percent) => `${name}, ${percent}. Elle est comprise dans chaque prix.`,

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
