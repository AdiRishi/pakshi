import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    title: "Other apps",
    why: "Your website tells these apps when something happens. An owner says where each one is.",
    noAddress: "No address yet",
    noAddressFor: (name: string) => `${name} has no address yet`,
    off: "Wants no more",
    failing: (name: string) => `${name} doesn't take everything`,
    hasFailed: (count: number) =>
      count === 1 ? "One message didn't arrive" : `${count} messages didn't arrive`,
    works: "Connected",
    byCode: "What the website's own code sends",

    address: "Address",
    ownersOnly:
      "Only an owner sees and changes the address, because everything that the website sends goes there.",
    addressHint:
      "The app shows it where you add a webhook, such as https://api.example.com/hooks. It often has a key in it, so don't pass it on.",
    done: "Saved. New messages go there from now on.",
    test: "Send a test",
    tested: "The test is on its way. It stands in the list below in a moment.",
    again: "Send again",
    againTitle: (count: number, name: string) =>
      count === 1
        ? `Send one message to ${name} again?`
        : `Send ${count} messages to ${name} again?`,
    againWhy: "They can arrive in another order than before. Your website tries for three days.",
    isAgain: "They are on their way again",
    lostWhy: "This stays on Home until somebody sends them again or says that it's fine.",
    fine: "It's fine",
    fineTitle: (count: number, name: string) =>
      count === 1
        ? `Leave it that one message never reached ${name}?`
        : `Leave it that ${count} messages never reached ${name}?`,
    fineWhy: "What was in them is forgotten, and nobody can send them again.",
    isFine: "It's off your list",
    offWhy: (name: string) =>
      `${name} answered that it wants no more, so nothing goes there. An owner can save its address again to go on.`,

    messages: "What was sent",
    messagesWhy:
      "What was in a message is forgotten once it has arrived, or 30 days after nobody tries any more. After that it can't be sent again.",
    none: "Nothing yet",
    noneWhy: "Messages stand here once something has happened that the app wants to know.",
    event: "What happened",
    own: "Written by the website",
    when: "When",
    state: "Status",
    states: {
      waiting: "On its way",
      taken: "Arrived",
      failed: "Didn't arrive",
      dropped: "Not sent",
    },
    tries: "Tries",
    answer: "Last answer",
    noAnswer: "No answer",
  },
  fr: {
    title: "Autres applications",
    why: "Votre site prévient ces applications quand quelque chose se passe. Un propriétaire dit où se trouve chacune.",
    noAddress: "Pas encore d'adresse",
    noAddressFor: (name) => `${name} n'a pas encore d'adresse`,
    off: "Ne veut plus rien",
    failing: (name) => `${name} n'accepte pas tout`,
    hasFailed: (count) =>
      count === 1 ? "Un message n'est pas arrivé" : `${count} messages ne sont pas arrivés`,
    works: "Connectée",
    byCode: "Ce que le code du site envoie lui-même",

    address: "Adresse",
    ownersOnly:
      "Seul un propriétaire voit et change l'adresse, car tout ce que le site envoie y va.",
    addressHint:
      "L'application la montre là où vous ajoutez un webhook, comme https://api.example.com/hooks. Elle contient souvent une clé, donc ne la donnez à personne.",
    done: "Enregistré. Les nouveaux messages y vont désormais.",
    test: "Envoyer un essai",
    tested: "L'essai est en route. Il apparaît dans la liste ci-dessous dans un instant.",
    again: "Renvoyer",
    againTitle: (count, name) =>
      count === 1 ? `Renvoyer un message à ${name} ?` : `Renvoyer ${count} messages à ${name} ?`,
    againWhy:
      "Ils peuvent arriver dans un autre ordre qu'avant. Votre site essaie pendant trois jours.",
    isAgain: "Ils sont de nouveau en route",
    lostWhy:
      "Cela reste sur l'accueil jusqu'à ce que quelqu'un les renvoie ou dise que ce n'est pas grave.",
    fine: "Ce n'est pas grave",
    fineTitle: (count, name) =>
      count === 1
        ? `Accepter qu'un message ne soit jamais arrivé chez ${name} ?`
        : `Accepter que ${count} messages ne soient jamais arrivés chez ${name} ?`,
    fineWhy: "Leur contenu est oublié, et personne ne peut plus les renvoyer.",
    isFine: "C'est retiré de votre liste",
    offWhy: (name) =>
      `${name} a répondu qu'elle ne voulait plus rien, donc rien n'y va. Un propriétaire peut enregistrer de nouveau son adresse pour continuer.`,

    messages: "Ce qui a été envoyé",
    messagesWhy:
      "Le contenu d'un message est oublié dès qu'il est arrivé, ou 30 jours après le dernier essai. Après, on ne peut plus le renvoyer.",
    none: "Rien pour l'instant",
    noneWhy:
      "Les messages apparaissent ici quand il s'est passé quelque chose que l'application veut savoir.",
    event: "Ce qui s'est passé",
    own: "Écrit par le site",
    when: "Quand",
    state: "État",
    states: { waiting: "En route", taken: "Arrivé", failed: "Pas arrivé", dropped: "Pas envoyé" },
    tries: "Essais",
    answer: "Dernière réponse",
    noAnswer: "Pas de réponse",
  },
});
