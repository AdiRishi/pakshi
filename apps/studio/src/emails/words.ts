import { inside } from "../content/list-words.ts";
import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    from: (address: string) => `Your website sends these by itself, from ${address}.`,
    connections: "Open Connections",
    lookThere:
      "Check Delivery history for the status of this email. You can test the sender in Connections.",
    email: "Email",
    when: "When it is sent",
    form: "Form",
    inLanguages: "Languages",
    without: (languages: string) => `Not in ${languages}`,
    wording: "Wording",
    wordings: { fixed: "Fixed wording", original: "Original wording" },
    ownWords: "Your own words",
    groups: { site: "Site messages", shop: "Orders", payments: "Payments", accounts: "Signing in" },
    missing: "Missing a language",
    noOwn: "Every email has its original wording",
    noOwnWhy: "Open an email to write it in your own words.",
    search: "Search emails",
    none: "This website sends no emails",
    noneWhy: "To change that, ask whoever looks after your website.",
    replyOf: (form: string) => `Reply to “${form}”`,
    replyWhen: "When somebody sends the form.",

    logo: "Logo",
    logoHint:
      "It stands at the top of all of them, in place of the name of your website. PNG, JPEG or GIF, at most 1 MB.",
    logoFile: "Logo of the emails",
    logoWhy: "Every email that goes out from now on has it.",
    logoDone: "Logo published",

    languages: "Languages of the email",
    places: {
      subject: "Subject",
      heading: "Heading",
      opening: "First sentences",
      note: "Your own note",
      button: "Button",
    },
    noteHint: "Such as “Collect it yourself? Ring the bell at the blue door.”",
    buttonHint: "It is only there when the email has something to open.",
    below: "Amounts, links and addresses stand below your words. They are always in the email.",
    siteBelow: "Your site fills in the rest of the email.",
    facts: "Details for each reader",
    plainAddress:
      "Readers see this address as text. Only addresses of your own website become links.",
    sides: "What you see",
    edit: "Edit",
    usedBy: "Belongs to the form",
    fallsBack: (languages: string, instead: string) =>
      `This email doesn't exist in ${languages}. Those readers get it in ${instead}. Whoever looks after your website can add it.`,
    fixed: "The words of this email are fixed",
    siteFixed: "Your site sets the wording. You can preview this email and send yourself a copy.",
    safety: "This notice tells people about a security change to their account.",
    fixedWhy:
      "It has a code that only its reader may know. So it always says the same, and nobody can be talked into passing the code on.",
    outdated: (places: string, count: number) =>
      `${places} ${count === 1 ? "is" : "are"} in Pakshi's words again. Yours had something in them that this email doesn't know any more.`,
    clash: "This email changed. Choose the wording to keep, then publish again.",
    notPublished: "Not published",
    publish: "Publish",
    published: "Email published",
    publishWhy: (languages: string) =>
      languages
        ? `Readers of ${languages} get your words from the next email on.`
        : "Your wording will apply to future emails.",
    unavailable:
      "You can no longer publish this version. Copy your changes before going back to Emails.",
    reset: "Restore original wording",
    sendTest: "Send a test",
    to: (address: string) => `To ${address}`,
    toInbox: "To the test inbox",
    isCaptured: "The test goes to the test inbox. Nobody gets it by email.",
    isSent: (address: string) => `The test is on its way to ${address}`,

    preview: "Preview",
    real: "This is the last real one. Only you see it here.",
    madeUp: "This preview uses example data.",
    noReal: "The last real one isn't there any more. Choose another example.",
    noRealTest: "A test never has real data. Choose an example to send yourself one.",
    example: "Example",
    showAs: "Show as",
    looks: { wide: "Wide", narrow: "Narrow", text: "Text" },
    sender: "From",

    history: "Delivery history",
    historyWhy: "The last 100 emails of the past 31 days. Addresses and contents aren't kept here.",
    needsLook: "Needs a look",
    allWent: "Nothing was refused, and nothing is unclear",
    tests: "Tests",
    test: "Test",
    kind: "Sent as",
    forVisitor: "Real email",
    bySite: "Message of your website",
    toTeam: "Message to your team",
    older: "An earlier version of this email",
    queued: "Queued",
    changedAt: "Last change",
    attempts: "Attempts",
    language: "Language",
    outcome: "Outcome",
    openEmail: "Open the email",
    nothingSent: "Nothing was sent in the last 31 days",
    nothingSentWhy: "Every email that your website sends shows up here, with what became of it.",
    outcomes: {
      queued: "Waiting to go out",
      captured: "In the test inbox",
      accepted: "Accepted",
      refused: "Refused",
      retrying: "Trying again",
      failed: "Failed",
      skipped: "Not sent",
      uncertain: "Unclear",
    },
    why: {
      queued: "It goes out in a moment.",
      captured: "This is a trial, so it stayed in the test inbox and nobody got it by email.",
      accepted:
        "The email service took it. That doesn't say whether it arrived or whether somebody read it.",
      refused: "The email service didn't take it, so nobody got it.",
      retrying: "The email service couldn't take it. Pakshi tries again by itself.",
      failed: "Pakshi will not try to send this email again.",
      skipped: "It wasn't sent, because it came too late, or nobody was there to read it any more.",
      uncertain:
        "The email service didn't answer. It may have arrived, so Pakshi doesn't send it a second time. Ask the reader before you send anything again.",
    },
    troubles: {
      sender: "Your website may not send from its address yet. Connections says what to do.",
      reader: "Staff who can edit people can check the reason on Home while the issue is open.",
      service: "The trouble came from the email service.",
    },
  },
  fr: {
    from: (address) => `Votre site les envoie de lui-même, depuis ${address}.`,
    connections: "Ouvrir les connexions",
    lookThere:
      "Consultez l'historique des envois pour connaître l'état de cet e-mail. Vous pouvez tester l'envoi dans les connexions.",
    email: "E-mail",
    when: "Quand il part",
    form: "Formulaire",
    inLanguages: "Langues",
    without: (languages) => `Pas en ${inside(languages)}`,
    wording: "Texte",
    wordings: { fixed: "Texte fixe", original: "Texte d'origine" },
    ownWords: "Vos propres mots",
    groups: {
      site: "Messages du site",
      shop: "Commandes",
      payments: "Paiements",
      accounts: "Connexion",
    },
    missing: "Langue manquante",
    noOwn: "Tous les e-mails ont leur texte d'origine",
    noOwnWhy: "Ouvrez un e-mail pour l'écrire avec vos propres mots.",
    search: "Rechercher un e-mail",
    none: "Ce site n'envoie aucun e-mail",
    noneWhy: "Pour changer cela, demandez à la personne qui s'occupe de votre site.",
    replyOf: (form) => `Réponse à « ${form} »`,
    replyWhen: "Quand quelqu'un envoie le formulaire.",

    logo: "Logo",
    logoHint:
      "Il est en haut de tous ces e-mails, à la place du nom de votre site. PNG, JPEG ou GIF, 1 Mo au plus.",
    logoFile: "Logo des e-mails",
    logoWhy: "Tous les e-mails qui partent à partir de maintenant l'auront.",
    logoDone: "Logo publié",

    languages: "Langues de l'e-mail",
    places: {
      subject: "Objet",
      heading: "Titre",
      opening: "Premières phrases",
      note: "Votre propre note",
      button: "Bouton",
    },
    noteHint: "Par exemple « Vous venez la chercher ? Sonnez à la porte bleue. »",
    buttonHint: "Il n'est là que si l'e-mail a quelque chose à ouvrir.",
    below:
      "Les montants, les liens et les adresses sont sous vos mots. Ils sont toujours dans l'e-mail.",
    siteBelow: "Votre site complète le reste de l'e-mail.",
    facts: "Détails pour chaque lecteur",
    plainAddress:
      "Les lecteurs voient cette adresse comme du texte. Seules celles de votre propre site deviennent des liens.",
    sides: "Ce que vous voyez",
    edit: "Modifier",
    usedBy: "Fait partie du formulaire",
    fallsBack: (languages, instead) =>
      `Cet e-mail n'existe pas en ${inside(languages)}. Ces lecteurs le reçoivent en ${inside(instead)}. La personne qui s'occupe de votre site peut l'ajouter.`,
    fixed: "Les mots de cet e-mail sont fixes",
    siteFixed:
      "Votre site définit le texte. Vous pouvez voir l'aperçu de cet e-mail et vous en envoyer une copie.",
    safety:
      "Cet avis informe les utilisateurs d'un changement concernant la sécurité de leur compte.",
    fixedWhy:
      "Il contient un code que seul son lecteur doit connaître. Il dit donc toujours la même chose, et personne ne peut être amené à transmettre le code.",
    outdated: (places, count) =>
      `${places} : ${count === 1 ? "ce texte est" : "ces textes sont"} de nouveau dans les mots de Pakshi. Les vôtres contenaient quelque chose que cet e-mail ne connaît plus.`,
    clash: "Cet e-mail a changé. Choisissez le texte à garder, puis publiez à nouveau.",
    notPublished: "Non publié",
    publish: "Publier",
    published: "E-mail publié",
    publishWhy: (languages) =>
      languages
        ? `Langues modifiées : ${languages}. Vos mots comptent dès le prochain e-mail.`
        : "Votre texte sera utilisé pour les prochains e-mails.",
    unavailable:
      "Vous ne pouvez plus publier cette version. Copiez vos modifications avant de revenir aux e-mails.",
    reset: "Rétablir le texte d'origine",
    sendTest: "Envoyer un test",
    to: (address) => `À ${address}`,
    toInbox: "Vers la boîte de test",
    isCaptured: "Le test va dans la boîte de test. Personne ne le reçoit par e-mail.",
    isSent: (address) => `Le test est en route vers ${address}`,

    preview: "Aperçu",
    real: "C'est le dernier vrai. Vous seul le voyez ici.",
    madeUp: "Cet aperçu utilise des données fictives.",
    noReal: "Le dernier vrai n'est plus là. Choisissez un autre exemple.",
    noRealTest: "Un test n'a jamais de vraies données. Choisissez un exemple pour vous l'envoyer.",
    example: "Exemple",
    showAs: "Afficher",
    looks: { wide: "Large", narrow: "Étroit", text: "Texte" },
    sender: "De",

    history: "Historique des envois",
    historyWhy:
      "Les 100 derniers e-mails des 31 derniers jours. Ni les adresses ni les contenus ne sont conservés ici.",
    needsLook: "À vérifier",
    allWent: "Rien n'a été refusé, et rien n'est incertain",
    tests: "Tests",
    test: "Test",
    kind: "Envoyé comme",
    forVisitor: "Vrai e-mail",
    bySite: "Message de votre site",
    toTeam: "Message à votre équipe",
    older: "Une version précédente de cet e-mail",
    queued: "Mis en file d'attente",
    changedAt: "Dernier changement",
    attempts: "Essais",
    language: "Langue",
    outcome: "Résultat",
    openEmail: "Ouvrir l'e-mail",
    nothingSent: "Rien n'a été envoyé ces 31 derniers jours",
    nothingSentWhy: "Chaque e-mail que votre site envoie s'affiche ici, avec son résultat.",
    outcomes: {
      queued: "En attente",
      captured: "Dans la boîte de test",
      accepted: "Accepté",
      refused: "Refusé",
      retrying: "Nouvel essai",
      failed: "Échoué",
      skipped: "Pas envoyé",
      uncertain: "Incertain",
    },
    why: {
      queued: "Il part dans un instant.",
      captured:
        "C'est un essai : il est resté dans la boîte de test et personne ne l'a reçu par e-mail.",
      accepted:
        "Le service d'e-mail l'a pris. Cela ne dit pas s'il est arrivé ni si quelqu'un l'a lu.",
      refused: "Le service d'e-mail ne l'a pas pris. Personne ne l'a donc reçu.",
      retrying: "Le service d'e-mail n'a pas pu le prendre. Pakshi réessaie de lui-même.",
      failed: "Pakshi ne tentera plus d'envoyer cet e-mail.",
      skipped:
        "Il n'est pas parti, parce qu'il arrivait trop tard ou qu'il n'y avait plus personne pour le lire.",
      uncertain:
        "Le service d'e-mail n'a pas répondu. Il est peut-être arrivé, donc Pakshi ne l'envoie pas une deuxième fois. Demandez au lecteur avant de renvoyer quelque chose.",
    },
    troubles: {
      sender:
        "Votre site ne peut pas encore envoyer depuis son adresse. Les connexions disent quoi faire.",
      reader:
        "Les collègues qui peuvent modifier les fiches des personnes peuvent consulter la raison sur l'accueil tant que le problème y figure.",
      service: "Le problème venait du service d'e-mail.",
    },
  },
});
