import { inside } from "../content/list-words.ts";
import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    title: "Settings",
    pages: {
      connections: "Connections",
      apps: "Connected apps",
      languages: "Languages",
      invoices: "Business and invoices",
      markets: "Markets",
      delivery: "Delivery",
      locations: "Locations",
      ways: "Payment methods",
      tax: "Tax",
      emails: "Emails",
      team: "Team",
      roles: "Roles",
      activity: "Who did what",
      website: "Website",
    },

    works: (provider: string, state: string) => `${provider}: ${state}`,
    nobodyCanPay: "Nobody can pay online",
    nobodyCanOrder: "Nobody can order",
    nobodyIssues: "Nobody issues them yet",
    whichNumber: "Which number comes next?",
    howMany: (people: number, invited: number) =>
      [`${people} ${people === 1 ? "person" : "people"}`, invited && `${invited} invited`]
        .filter(Boolean)
        .join(", "),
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
    untaken: (currencies: string, provider: string) =>
      `Nobody can pay online in ${currencies}. The settings for ${provider} only name other currencies. If your account there takes more, ask whoever looks after your website to add them.`,
    missing: (currencies: string, provider: string) =>
      `Nobody can pay online in ${currencies} yet. Pakshi still needs this from your account at ${provider}:`,
    refused: (currencies: string, provider: string) =>
      `Nobody can pay online in ${currencies} at the moment. Look in your account at ${provider} whether the key still exists. Then give a new one to whoever looks after your website.`,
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

    taxFor: (countries: string) => `It works out the tax in ${countries}.`,
    taxForNone: "It works out the tax in no country yet.",
    chooseTax: "Choose the countries",
    taxCalculator: {
      test: (calculator: string) =>
        `${calculator} has test keys, so its tax may be wrong. Ask whoever looks after your website to put in the live keys.`,
      missing: (calculator: string) =>
        `${calculator} can't work out any tax yet. Pakshi still needs this from your account there:`,
      refused: (calculator: string) =>
        `${calculator} can't work out any tax at the moment. Look in your account there whether the key still exists. Then give a new one to whoever looks after your website.`,
      unclear: (calculator: string) =>
        `${calculator} isn't responding at the moment. Try again in a few minutes.`,
    },

    sendsNone: "Sends no emails",
    sendsNoneWhy:
      "Nobody gets a receipt or a code by email. To change that, ask whoever looks after your website for an address to send from.",
    emailStates: {
      ready: "Connected",
      unverified: "Not verified yet",
      refused: "The last email wasn't accepted",
      uncertain: "The last email wasn't confirmed",
      unused: "Nothing sent with the current sender setting yet",
      missing: "Not connected yet",
      pretend: "Only a trial",
    },
    sends: {
      ready: (address: string) => `Emails come from ${address}.`,
      unverified: (address: string) =>
        `Nobody gets emails from ${address} yet, because its domain isn't verified. Ask whoever looks after your website to do that.`,
      refused: (address: string) =>
        `Send yourself a test to check whether other emails from ${address} can go out.`,
      uncertain: (address: string) =>
        `The email service didn't say whether it took the last email from ${address}. It may have arrived, so check before anybody sends it again.`,
      unused: (address: string) =>
        `Emails come from ${address}. Send yourself one to check the current sender setting.`,
      missing: (address: string) =>
        `Nobody gets emails from ${address} yet. Ask whoever looks after your website to deploy it again.`,
      pretend: () => "Emails go only to the test inbox.",
    },
    tryEmail: "Send me one",
    isTried: "It's on its way to you",
    lastSent: (moment: string) => `The service last confirmed an email ${moment}.`,

    firstLanguage: "The first language of your website. Studio opens content in it.",
    otherLanguage: "Another language of your website",
    toTranslations: "Translations",
    whenMissing: (first: string) =>
      `Where a menu has no text in a language, it shows the one in ${first}. What a page shows instead is decided in the code of your website.`,
    languagesWhy:
      "Your website has these languages in its code. To add one, ask whoever looks after your website.",
    tax: "Tax",
    taxIs: (name: string, percent: string) => `${name}, ${percent}. It's in every price.`,

    activityWhy: "What your team changed, sent and downloaded",
    nobodyGets: "Nobody on the team gets emails",
    nobodyGetsWhy:
      "New answers to forms and failures only show up in Studio. Each person can turn emails on in their own account.",
    yourAccount: "Your account",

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
      apps: "Applications connectées",
      languages: "Langues",
      invoices: "Entreprise et factures",
      markets: "Marchés",
      delivery: "Livraison",
      locations: "Sites",
      ways: "Moyens de paiement",
      tax: "Taxes",
      emails: "E-mails",
      team: "Équipe",
      roles: "Rôles",
      activity: "Qui a fait quoi",
      website: "Site web",
    },

    works: (provider, state) => `${provider} : ${state}`,
    nobodyCanPay: "Personne ne peut payer en ligne",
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
    untaken: (currencies, provider) =>
      `Personne ne peut payer en ligne en ${currencies}. Les réglages de ${provider} ne nomment que d'autres devises. Si votre compte en accepte plus, demandez à la personne qui s'occupe de votre site de les ajouter.`,
    missing: (currencies, provider) =>
      `Personne ne peut encore payer en ligne en ${currencies}. Il manque encore ceci de votre compte chez ${provider} :`,
    refused: (currencies, provider) =>
      `Personne ne peut payer en ligne en ${currencies} en ce moment. Vérifiez dans votre compte chez ${provider} si la clé existe encore. Donnez-en ensuite une nouvelle à la personne qui s'occupe de votre site.`,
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

    taxFor: (countries) => `Il calcule la taxe pour : ${countries}.`,
    taxForNone: "Il ne calcule encore la taxe d'aucun pays.",
    chooseTax: "Choisir les pays",
    taxCalculator: {
      test: (calculator) =>
        `${calculator} a des clés d'essai, sa taxe peut donc être fausse. Demandez à la personne qui s'occupe de votre site de mettre les clés réelles.`,
      missing: (calculator) =>
        `${calculator} ne peut encore calculer aucune taxe. Il manque ceci, à trouver dans votre compte :`,
      refused: (calculator) =>
        `${calculator} ne peut calculer aucune taxe en ce moment. Vérifiez dans votre compte si la clé existe encore. Donnez-en ensuite une nouvelle à la personne qui s'occupe de votre site.`,
      unclear: (calculator) =>
        `${calculator} ne répond pas en ce moment. Réessayez dans quelques minutes.`,
    },

    sendsNone: "N'envoie pas d'e-mails",
    sendsNoneWhy:
      "Personne ne reçoit de reçu ni de code par e-mail. Pour changer cela, demandez une adresse d'envoi à la personne qui s'occupe de votre site.",
    emailStates: {
      ready: "Relié",
      unverified: "Pas encore vérifié",
      refused: "Le dernier e-mail n'a pas été accepté",
      uncertain: "Le dernier e-mail n'a pas été confirmé",
      unused: "Rien n'a encore été envoyé avec le réglage actuel de l'expéditeur",
      missing: "Pas encore relié",
      pretend: "Seulement un essai",
    },
    sends: {
      ready: (address) => `Les e-mails partent de ${address}.`,
      unverified: (address) =>
        `Personne ne reçoit encore d'e-mails de ${address}, car son domaine n'est pas vérifié. Demandez-le à la personne qui s'occupe de votre site.`,
      refused: (address) =>
        `Envoyez-vous un essai pour vérifier si les autres e-mails de ${address} peuvent partir.`,
      uncertain: (address) =>
        `Le service d'e-mail n'a pas dit s'il a pris le dernier e-mail de ${address}. Il est peut-être arrivé : vérifiez avant que quelqu'un ne le renvoie.`,
      unused: (address) =>
        `Les e-mails partent de ${address}. Envoyez-vous-en un pour vérifier le réglage actuel de l'expéditeur.`,
      missing: (address) =>
        `Personne ne reçoit encore d'e-mails de ${address}. Demandez à la personne qui s'occupe de votre site de le déployer à nouveau.`,
      pretend: () => "Les e-mails arrivent uniquement dans la boîte de réception de test.",
    },
    tryEmail: "M'en envoyer un",
    isTried: "Il est en route vers vous",
    lastSent: (moment) => `Dernier envoi confirmé par le service : ${moment}.`,

    firstLanguage: "La première langue de votre site. Studio ouvre le contenu dans celle-ci.",
    otherLanguage: "Une autre langue de votre site",
    toTranslations: "Traductions",
    whenMissing: (first) =>
      `Quand un menu n'a pas de texte dans une langue, il affiche celui en ${inside(first)}. Pour une page, c'est le code de votre site qui décide.`,
    languagesWhy:
      "Les langues de votre site sont dans son code. Pour en ajouter une, demandez à la personne qui s'occupe de votre site.",
    tax: "Taxe",
    taxIs: (name, percent) => `${name}, ${percent}. Elle est comprise dans chaque prix.`,

    activityWhy: "Ce que votre équipe a modifié, envoyé et téléchargé",
    nobodyGets: "Personne dans l'équipe ne reçoit d'e-mails",
    nobodyGetsWhy:
      "Les nouvelles réponses aux formulaires et les échecs s'affichent seulement dans Studio. Chacun peut activer les e-mails dans son propre compte.",
    yourAccount: "Votre compte",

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
