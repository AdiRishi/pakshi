import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    automatic: "Automatic emails",
    automaticWhy: "Open an email to preview it and see which parts you can change.",
    groups: { site: "Site messages", shop: "Orders", payments: "Payments", accounts: "Signing in" },
    ownWords: "Your own words",

    logo: "Logo",
    logoHint:
      "It stands at the top of all of them, in place of the name of your website. PNG, JPEG or GIF, at most 1 MB.",
    logoFile: "Logo of the emails",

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
    fixed: "The words of this email are fixed",
    siteFixed: "Your site sets the wording. You can preview this email and send yourself a copy.",
    safety: "This notice tells people about a security change to their account.",
    fixedWhy:
      "It has a code that only its reader may know. So it always says the same, and nobody can be talked into passing the code on.",
    outdated: (places: string, count: number) =>
      `${places} ${count === 1 ? "is" : "are"} in Pakshi's words again. Yours had something in them that this email doesn't know any more.`,
    clash: "Somebody else changed this email meanwhile. Choose whose words stay, and save again.",
    done: "Email saved",
    unavailable:
      "You can no longer save this version. Copy your changes before going back to Emails.",
    reset: "Restore original wording",
    sendToMyself: "Send it to myself",
    local: "Test email queued for the local inbox",
    isSent: (address: string) => `The email is on its way to ${address}`,

    preview: "Preview",
    real: "This is the last real order.",
    madeUp: "This preview uses example data.",
    subjectIs: "Subject:",
  },
  fr: {
    automatic: "E-mails automatiques",
    automaticWhy: "Ouvrez un e-mail pour voir son aperçu et les parties que vous pouvez modifier.",
    groups: {
      site: "Messages du site",
      shop: "Commandes",
      payments: "Paiements",
      accounts: "Connexion",
    },
    ownWords: "Vos propres mots",

    logo: "Logo",
    logoHint:
      "Il est en haut de tous ces e-mails, à la place du nom de votre site. PNG, JPEG ou GIF, 1 Mo au plus.",
    logoFile: "Logo des e-mails",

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
    fixed: "Les mots de cet e-mail sont fixes",
    siteFixed:
      "Votre site définit le texte. Vous pouvez voir l'aperçu de cet e-mail et vous en envoyer une copie.",
    safety:
      "Cet avis informe les utilisateurs d'un changement concernant la sécurité de leur compte.",
    fixedWhy:
      "Il contient un code que seul son lecteur doit connaître. Il dit donc toujours la même chose, et personne ne peut être amené à transmettre le code.",
    outdated: (places, count) =>
      `${places} : ${count === 1 ? "ce texte est" : "ces textes sont"} de nouveau dans les mots de Pakshi. Les vôtres contenaient quelque chose que cet e-mail ne connaît plus.`,
    clash:
      "Quelqu'un d'autre a modifié cet e-mail entre-temps. Choisissez les mots à garder, puis enregistrez de nouveau.",
    done: "E-mail enregistré",
    unavailable:
      "Vous ne pouvez plus enregistrer cette version. Copiez vos modifications avant de revenir aux e-mails.",
    reset: "Rétablir le texte d'origine",
    sendToMyself: "Me l'envoyer",
    local: "E-mail de test prévu pour la boîte de réception locale",
    isSent: (address) => `L'e-mail est en route vers ${address}`,

    preview: "Aperçu",
    real: "C'est la dernière vraie commande.",
    madeUp: "Cet aperçu utilise des données fictives.",
    subjectIs: "Objet :",
  },
});
