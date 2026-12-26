import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "Your account",
    computers: "Computers that can deploy",
    computersWhy: (days: number) =>
      `A computer that nobody has used for ${days} days is disconnected by itself.`,
    none: "None. This command connects the computer that you run it on:",
    copyCommand: "Copy the command",
    lastUsed: (when: string) => `Last used ${when}`,
    disconnect: "Disconnect",
    disconnectAsk: (computer: string) => `Disconnect ${computer}?`,
    disconnectWhy: "It can't deploy for you any more, until you connect it again.",
    language: "Language",
    languages: { en: "English", fr: "Français" },

    connect: (computer: string) => `Let ${computer} deploy for you?`,
    connectAs: (email: string) =>
      `You are signed in as ${email}. The pakshi command on that computer can then do what you can:`,
    can: [
      "Deploy the sites of your teams, and go back to an earlier release",
      "Change their secrets, import content, and sign in there as a visitor",
      "Where you are a lead: copy all data, change domains, make links with which somebody becomes an owner in Studio, and delete them",
    ],
    onlyYou: "Go on only if you ran npx pakshi login yourself, a moment ago.",
    allow: "Let it in and show the code",
    no: "No, go to my sites",
    code: (computer: string) => `Type this code on ${computer}`,
    codeWhy:
      "It works for ten minutes, and only in the terminal where you ran npx pakshi login. Give it to nobody who asks for it. Then you can close this page.",
    incomplete: "This link isn't complete",
    incompleteWhy: "Copy the whole link that the command printed.",
  },
  fr: {
    title: "Votre compte",
    computers: "Ordinateurs qui peuvent déployer",
    computersWhy: (days) =>
      `Un ordinateur que personne n'a utilisé depuis ${days} jours est déconnecté de lui-même.`,
    none: "Aucun. Cette commande connecte l'ordinateur sur lequel vous la lancez :",
    copyCommand: "Copier la commande",
    lastUsed: (when) => `Dernière utilisation : ${when}`,
    disconnect: "Déconnecter",
    disconnectAsk: (computer) => `Déconnecter ${computer} ?`,
    disconnectWhy: "Il ne peut plus déployer pour vous, tant que vous ne le reconnectez pas.",
    language: "Langue",
    languages: { en: "English", fr: "Français" },

    connect: (computer) => `Laisser ${computer} déployer pour vous ?`,
    connectAs: (email) =>
      `Vous êtes connecté avec ${email}. La commande pakshi sur cet ordinateur peut alors faire ce que vous pouvez :`,
    can: [
      "Déployer les sites de vos équipes, et revenir à une version précédente",
      "Changer leurs secrets, importer du contenu, et s'y connecter comme visiteur",
      "Là où vous êtes responsable : copier toutes les données, changer les domaines, créer des liens avec lesquels quelqu'un devient propriétaire dans Studio, et les supprimer",
    ],
    onlyYou: "Ne continuez que si vous venez de lancer npx pakshi login vous-même.",
    allow: "L'autoriser et afficher le code",
    no: "Non, aller à mes sites",
    code: (computer) => `Tapez ce code sur ${computer}`,
    codeWhy:
      "Il fonctionne dix minutes, et seulement dans le terminal où vous avez lancé npx pakshi login. Ne le donnez à personne qui le demande. Ensuite, vous pouvez fermer cette page.",
    incomplete: "Ce lien n'est pas complet",
    incompleteWhy: "Copiez tout le lien que la commande a affiché.",
  },
});
