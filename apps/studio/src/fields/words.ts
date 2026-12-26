import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    untitled: "Untitled",
    isEmpty: "Nothing filled in",
    gone: "Not there any more",
    hidden: "Your role doesn't show this",
    fromRecord: "Days that it has already",
    currency: "Currency",
    addressName: "Name of whoever is there",
    addressPhone: "Phone number there",
    hiddenAmount: "There is an amount, and your role doesn't show it.",
    dropped: (amounts: string) =>
      `${amounts} is still kept here, and the website no longer uses it. It goes when you save.`,
    zone: (zone: string) => `This is the time of your site: ${zone}.`,

    address: "Web address",
    addressHint: (address: string) => `${address}. Links to an old address keep working.`,
    addressFollows: "Made from the title",

    add: "Add",
    addSection: "Add a section",
    choose: "Choose…",
    newItem: "New",
    actionsFor: (item: string) => `Actions for ${item}`,
    duplicate: "Duplicate",
    remove: "Remove",
    removeOne: (item: string) => `Remove ${item}`,
    removed: (item: string) => `Removed “${item}”`,
    undo: "Undo",
    needsAttention: "Something is missing in here",
    isUnfinished: "Unfinished",

    heading: "Heading",
    smallHeading: "Smaller heading",
    notDescribed: "Without a description",
    noPicture: "A picture that nobody has chosen yet",
  },
  fr: {
    untitled: "Sans titre",
    isEmpty: "Rien de rempli",
    gone: "N'existe plus",
    hidden: "Votre rôle ne montre pas ceci",
    fromRecord: "Jours déjà indiqués",
    currency: "Devise",
    addressName: "Nom de la personne sur place",
    addressPhone: "Numéro de téléphone sur place",
    hiddenAmount: "Il y a un montant, et votre rôle ne le montre pas.",
    dropped: (amounts) =>
      `${amounts} est encore gardé ici, et le site ne l'utilise plus. Il disparaît à l'enregistrement.`,
    zone: (zone) => `C'est l'heure de votre site : ${zone}.`,

    address: "Adresse web",
    addressHint: (address) =>
      `${address}. Les liens vers une ancienne adresse continuent de fonctionner.`,
    addressFollows: "Créée à partir du titre",

    add: "Ajouter",
    addSection: "Ajouter une section",
    choose: "Choisir…",
    newItem: "Nouveau",
    actionsFor: (item) => `Actions pour ${item}`,
    duplicate: "Dupliquer",
    remove: "Retirer",
    removeOne: (item) => `Retirer ${item}`,
    removed: (item) => `« ${item} » est retiré`,
    undo: "Annuler",
    needsAttention: "Il manque quelque chose ici",
    isUnfinished: "À finir",

    heading: "Titre",
    smallHeading: "Petit titre",
    notDescribed: "Sans description",
    noPicture: "Une image que personne n'a encore choisie",
  },
});
