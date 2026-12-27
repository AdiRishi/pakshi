import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "Your account",
    computers: "Connected computers",
    computersWhy: (days: number) =>
      `A computer that nobody has used for ${days} days is disconnected by itself.`,
    none: "None. This command lets the computer that you run it on work on all your sites:",
    copyCommand: "Copy the command",
    lastUsed: (when: string) => `Last used ${when}`,
    disconnect: "Disconnect",
    allSites: "All your sites, with everything that you can do there",
    oneSite: {
      preview: (site: string) => `Only ${site}: build and preview`,
      production: (site: string) => `Only ${site}: build, preview and deploy to production`,
    },
    disconnectAsk: (computer: string) => `Disconnect ${computer}?`,
    disconnectWhy: (access: string) =>
      `${access}. This login ends, until you connect the computer again. Its other logins stay.`,
    language: "Language",
    languages: { en: "English", fr: "Français" },

    connect: (computer: string) => `Let ${computer} work on all your sites?`,
    connectAs: (email: string) =>
      `You are signed in as ${email}. This login isn't limited to one site. The pakshi command on that computer can then do what you can:`,
    can: [
      "Deploy the sites of your teams, and go back to an earlier release",
      "Change their secrets, import content, and sign in there as a visitor",
      "Where you are a lead: copy all data, change domains, make links with which somebody becomes an owner in Studio, and delete them",
    ],
    ratherOneSite:
      "Is it for an agent that builds one site? Then don't go on here. Run npx pakshi login --project with the address of that site's page.",
    onlyYou: "Go on only if you ran npx pakshi login yourself, a moment ago.",
    allow: "Let it in and show the code",
    no: "No, go to my sites",
    code: (computer: string) => `Type this code on ${computer}`,
    codeWhy:
      "It works for ten minutes, and only in the terminal where you ran npx pakshi login. Give it to nobody who asks for it. Then you can close this page.",

    connectSite: (computer: string, site: string) => `Let ${computer} work on ${site}?`,
    site: "Site",
    team: "Team",
    signedInAs: "Signed in as",
    access: "What it may do",
    accesses: {
      preview: "Build and preview",
      production: "Build, preview and deploy to production",
    },
    accessHints: {
      preview: "It uploads builds for you to look at. What visitors get stays as it is.",
      production:
        "It can also change what visitors get, at any time and without asking you again. Code that it deploys can read and change all data of the site.",
    },
    never:
      "With either choice, this login can't publish content, make somebody an owner in Studio, or change the site's secrets, domains or team.",
    onlyLogin: "This limits the login, not the computer",
    onlyLoginWhy:
      "Whatever runs on the computer can also use any other login or deploy key that it finds there. Give an agent a workspace that has only this login.",
    alsoAccount: (computer: string) =>
      `A computer named ${computer} has a login for all your sites`,
    alsoAccountWhy:
      "If it is this one, whatever runs there can use that login instead, and your choice here limits nothing. Disconnect it first, or give an agent a workspace that has only this login.",
    toComputers: "Your computers",
    onlyYours: "Go on only if you or your agent started this login, a moment ago.",
    codeFor: {
      preview: (computer: string, site: string) =>
        `${computer} can then build and preview ${site}.`,
      production: (computer: string, site: string) =>
        `${computer} can then build and preview ${site}, and deploy it to production.`,
    },
    siteCodeWhy:
      "The code works for ten minutes, and only where the command printed your link. Type it there, or give it to your agent that sent you the link. Give it to nobody else. Then you can close this page.",
    noSite: "This site isn't here for you",
    noSiteWhy: (site: string, email: string) => `${email} can't work on ${site}`,
    noSiteHelp:
      "Nobody made a site of this name, or you aren't in its team. Check the link, or sign in with another address.",

    incomplete: "This link isn't complete",
    incompleteWhy: "Copy the whole link that the command printed.",
  },
  fr: {
    title: "Votre compte",
    computers: "Ordinateurs connectés",
    computersWhy: (days) =>
      `Un ordinateur que personne n'a utilisé depuis ${days} jours est déconnecté de lui-même.`,
    none: "Aucun. Avec cette commande, l'ordinateur sur lequel vous la lancez peut travailler sur tous vos sites :",
    copyCommand: "Copier la commande",
    lastUsed: (when) => `Dernière utilisation : ${when}`,
    disconnect: "Déconnecter",
    allSites: "Tous vos sites, avec tout ce que vous pouvez y faire",
    oneSite: {
      preview: (site) => `Seulement ${site} : construire et prévisualiser`,
      production: (site) => `Seulement ${site} : construire, prévisualiser et mettre en production`,
    },
    disconnectAsk: (computer) => `Déconnecter ${computer} ?`,
    disconnectWhy: (access) =>
      `${access}. Cette connexion prend fin, jusqu'à ce que vous reconnectiez l'ordinateur. Ses autres connexions restent.`,
    language: "Langue",
    languages: { en: "English", fr: "Français" },

    connect: (computer) => `Laisser ${computer} travailler sur tous vos sites ?`,
    connectAs: (email) =>
      `Vous êtes connecté avec ${email}. Cette connexion n'est pas limitée à un site. La commande pakshi sur cet ordinateur peut alors faire ce que vous pouvez :`,
    can: [
      "Déployer les sites de vos équipes, et revenir à une version précédente",
      "Changer leurs secrets, importer du contenu, et s'y connecter comme visiteur",
      "Là où vous êtes responsable : copier toutes les données, changer les domaines, créer des liens avec lesquels quelqu'un devient propriétaire dans Studio, et les supprimer",
    ],
    ratherOneSite:
      "C'est pour un agent qui construit un seul site ? Alors ne continuez pas ici. Lancez npx pakshi login --project avec l'adresse de la page de ce site.",
    onlyYou: "Ne continuez que si vous venez de lancer npx pakshi login vous-même.",
    allow: "L'autoriser et afficher le code",
    no: "Non, aller à mes sites",
    code: (computer) => `Tapez ce code sur ${computer}`,
    codeWhy:
      "Il fonctionne dix minutes, et seulement dans le terminal où vous avez lancé npx pakshi login. Ne le donnez à personne qui le demande. Ensuite, vous pouvez fermer cette page.",

    connectSite: (computer, site) => `Laisser ${computer} travailler sur ${site} ?`,
    site: "Site",
    team: "Équipe",
    signedInAs: "Connecté avec",
    access: "Ce qu'il peut faire",
    accesses: {
      preview: "Construire et prévisualiser",
      production: "Construire, prévisualiser et mettre en production",
    },
    accessHints: {
      preview:
        "Il envoie des versions que vous pouvez regarder. Ce que les visiteurs reçoivent ne change pas.",
      production:
        "Il peut aussi changer ce que les visiteurs reçoivent, à tout moment et sans vous le redemander. Le code qu'il déploie peut lire et changer toutes les données du site.",
    },
    never:
      "Dans les deux cas, cette connexion ne permet pas de publier du contenu, de rendre quelqu'un propriétaire dans Studio, ni de changer les secrets, les domaines ou l'équipe du site.",
    onlyLogin: "Ceci limite la connexion, pas l'ordinateur",
    onlyLoginWhy:
      "Ce qui tourne sur l'ordinateur peut aussi utiliser toute autre connexion ou clé de déploiement qui s'y trouve. Donnez à un agent un espace de travail qui n'a que cette connexion.",
    alsoAccount: (computer) =>
      `Un ordinateur nommé ${computer} a une connexion pour tous vos sites`,
    alsoAccountWhy:
      "Si c'est celui-ci, ce qui y tourne peut utiliser cette autre connexion, et votre choix ici ne limite rien. Déconnectez-la d'abord, ou donnez à un agent un espace de travail qui n'a que cette connexion.",
    toComputers: "Vos ordinateurs",
    onlyYours: "Ne continuez que si vous ou votre agent venez de demander cette connexion.",
    codeFor: {
      preview: (computer, site) => `${computer} peut alors construire et prévisualiser ${site}.`,
      production: (computer, site) =>
        `${computer} peut alors construire et prévisualiser ${site}, et le mettre en production.`,
    },
    siteCodeWhy:
      "Le code fonctionne dix minutes, et seulement là où la commande a affiché votre lien. Tapez-le là, ou donnez-le à votre agent qui vous a envoyé le lien. Ne le donnez à personne d'autre. Ensuite, vous pouvez fermer cette page.",
    noSite: "Ce site n'est pas ici pour vous",
    noSiteWhy: (site, email) => `${email} ne peut pas travailler sur ${site}`,
    noSiteHelp:
      "Personne n'a créé de site de ce nom, ou vous n'êtes pas dans son équipe. Vérifiez le lien, ou connectez-vous avec une autre adresse.",

    incomplete: "Ce lien n'est pas complet",
    incompleteWhy: "Copiez tout le lien que la commande a affiché.",
  },
});
