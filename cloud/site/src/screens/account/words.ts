import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "Your account",
    name: "Name",
    nameHint: "Your colleagues see it in place of your address.",
    signedInWith: (email: string) => `You sign in with ${email}, and our emails go there.`,
    newAddress: "Change address",

    computers: "Connected computers",
    computersWhy: (days: number) =>
      `The pakshi command works there with your access. A computer that nobody uses for ${days} days is disconnected.`,
    noComputers: "None yet. The pakshi command needs one of these to work with your sites.",
    connectOne: "Connect a computer",
    connectWhy: "Run this on it. It prints a link, where you say what the computer may do.",
    connectAgent:
      "For an agent that builds one site, use the command on the page of that site. It limits the login to that site.",
    copyCommand: "Copy the command",
    lastUsed: (when: string) => `Used ${when}`,
    disconnect: "Disconnect",
    disconnectAsk: (computer: string) => `Disconnect ${computer}?`,
    disconnectWhy: (access: string) =>
      `This ends one login: ${access} Other logins of the computer stay.`,

    passkeys: "Passkeys",
    passkeysWhy:
      "Sign in with your fingerprint, your face or the PIN of your device, without a code by email. Have you lost a device? Delete its passkey, and sign out everywhere.",
    addPasskey: "Add a passkey",
    passkeyAdded: "This device has a passkey now.",
    /** Such as "Chrome on Android". A browser can keep quiet about both. */
    passkeyOn: (browser: string | null, system: string | null) =>
      [browser ?? "A browser", system].filter(Boolean).join(" on "),
    addedAt: (when: string) => `Added ${when}`,
    passkeyElsewhere: (host: string) => `It works only at ${host}.`,
    deletePasskey: "Delete",
    deletePasskeyAsk: (name: string) => `Delete the passkey of ${name}?`,
    deletePasskeyWhy: "You can still sign in with a code by email.",

    language: "Language",
    languageWhy: "This website shows",
    languages: { en: "English", fr: "Français" },
    notSaved: "The language wasn't saved. Try again in a minute.",

    leaving: "Signing out",
    here: "This browser",
    signOut: "Sign out",
    everywhere: "Every browser",
    everywhereWhy: "Connected computers stay connected. You disconnect them above.",
    signOutEverywhere: "Sign out everywhere",
    delete: "Delete your account",
    deleteWhy: "Your sites and releases stay with their teams.",
    toDelete: "Delete…",
    administrator:
      "You are an administrator. Another administrator has to end that before you can delete your account.",

    asked: "Who asks",
    computer: "Computer",
    site: "Site",
    allSites: "All your sites",
    team: "Team",
    signedInAs: "Signed in as",
    itCan: "It can",
    itCannot: "It can't",

    connect: (computer: string) => `Let ${computer} work on all your sites?`,
    access: "What it may do",
    asYou: "The pakshi command on that computer can then do what you can.",
    can: [
      "Deploy the sites of your teams, and go back to an earlier release",
      "Change their secrets, import content, and sign in there as a visitor",
      "Where you are a lead: copy all data, change domains, make owners in Studio, and delete sites",
    ],
    ratherOneSite: "Is it for an agent that builds one site?",
    ratherOneSiteWhy:
      "Then don't go on here. Copy the command on the page of that site. Its login works on that site only, and can be limited to previews.",
    onlyYou: "Go on only if you ran npx pakshi login yourself, a moment ago.",
    allow: "Let it in and show the code",
    no: "No, go to my sites",

    connectSite: (computer: string, site: string) => `Let ${computer} work on ${site}?`,
    accessWhy: "Choose how far it can go",
    accesses: {
      preview: "Build and preview",
      production: "Build, preview and deploy to production",
    },
    accessHints: {
      preview: "You look at each build, and publish it yourself.",
      production: "Visitors get what it deploys, at any time and without asking you again.",
    },
    canWith: {
      preview: ["Upload builds, and make previews with their own data"],
      production: [
        "Upload builds, and make previews with their own data",
        "Change what visitors get, with a new release or an earlier one",
        "Deploy code that reads and changes all data of the site",
      ],
    },
    never: {
      preview: [
        "Change what visitors get",
        "Publish content, make owners in Studio, or change secrets, domains or the team",
      ],
      production: [
        "Publish content, make owners in Studio, or change secrets, domains or the team",
      ],
    },
    allowTo: {
      preview: "Allow previews and show the code",
      production: "Allow deployment and show the code",
    },
    onlyYours: "Go on only if you or your agent started this login, a moment ago.",
    onlyLogin: "This limits the login, not the computer",
    onlyLoginWhy:
      "Whatever runs on the computer can also use any other login or deploy key that it finds there. Give an agent a workspace that has only this login.",
    alsoAccount: (computer: string) =>
      `A computer named ${computer} has a login for all your sites`,
    alsoAccountWhy:
      "If it is this one, whatever runs there can use that login instead, and your choice here limits nothing. Disconnect it first, or give an agent a workspace that has only this login.",

    code: (computer: string) => `Type this code on ${computer}`,
    codeFacts: "It works once, and for ten minutes.",
    yourCode: "Your code",
    copyCode: "Copy the code",
    typeInTerminal:
      "Type it in the terminal where you ran npx pakshi login. Give it to nobody who asks for it.",
    typeThere:
      "Type it where the command printed your link, or give it to your agent that sent you the link. Give it to nobody else.",
    afterwards: {
      preview: (site: string) =>
        `The computer can then make previews of ${site}. They come to the page Previews of the site, where you publish the one that you want.`,
      production: (site: string) =>
        `The computer can then make previews of ${site}, and deploy it to production. The page Releases of the site shows each time.`,
    },
    afterwardsAll: "The computer can then work on all your sites.",
    endIt:
      "You can end this login at any time, under Connected computers on the page of your account.",
    toComputers: "Connected computers",
    toSite: (site: string) => `Open ${site}`,
    toSites: "Open my sites",

    noSite: "This site isn't here for you",
    noSiteWhy: (site: string, email: string) => `${email} can't work on ${site}`,
    noSiteHelp:
      "Nobody made a site of this name, or you aren't in its team. Check the link, or sign in with another address.",
    incomplete: "This link isn't complete",
    incompleteWhy: "Copy the whole link that the command printed",
    incompleteHelp: "If you don't find it any more, run the command again. It prints a new one.",
  },
  fr: {
    title: "Votre compte",
    name: "Nom",
    nameHint: "Vos collègues le voient à la place de votre adresse.",
    signedInWith: (email) => `Vous vous connectez avec ${email}, et nos e-mails y arrivent.`,
    newAddress: "Changer d'adresse",

    computers: "Ordinateurs connectés",
    computersWhy: (days) =>
      `La commande pakshi y travaille avec votre accès. Un ordinateur que personne n'utilise pendant ${days} jours est déconnecté.`,
    noComputers:
      "Aucun pour l'instant. La commande pakshi en a besoin pour travailler avec vos sites.",
    connectOne: "Connecter un ordinateur",
    connectWhy:
      "Lancez ceci sur l'ordinateur. La commande affiche un lien, où vous dites ce qu'il peut faire.",
    connectAgent:
      "Pour un agent qui construit un seul site, prenez la commande sur la page de ce site. Elle limite la connexion à ce site.",
    copyCommand: "Copier la commande",
    lastUsed: (when) => `Dernière utilisation : ${when}`,
    disconnect: "Déconnecter",
    disconnectAsk: (computer) => `Déconnecter ${computer} ?`,
    disconnectWhy: (access) =>
      `Ceci met fin à une connexion : ${access} Les autres connexions de l'ordinateur restent.`,

    passkeys: "Clés d'accès",
    passkeysWhy:
      "Connectez-vous avec votre empreinte, votre visage ou le code de votre appareil, sans code par e-mail. Vous avez perdu un appareil ? Supprimez sa clé d'accès, et déconnectez-vous partout.",
    addPasskey: "Ajouter une clé d'accès",
    passkeyAdded: "Cet appareil a maintenant une clé d'accès.",
    passkeyOn: (browser, system) =>
      [browser ?? "Un navigateur", system].filter(Boolean).join(" sur "),
    addedAt: (when) => `Ajoutée ${when}`,
    passkeyElsewhere: (host) => `Elle ne fonctionne que sur ${host}.`,
    deletePasskey: "Supprimer",
    deletePasskeyAsk: (name) => `Supprimer la clé d'accès de ${name} ?`,
    deletePasskeyWhy: "Vous pouvez toujours vous connecter avec un code par e-mail.",

    language: "Langue",
    languageWhy: "Ce site web s'affiche en",
    languages: { en: "English", fr: "Français" },
    notSaved: "La langue n'a pas été enregistrée. Réessayez dans une minute.",

    leaving: "Déconnexion",
    here: "Ce navigateur",
    signOut: "Se déconnecter",
    everywhere: "Tous les navigateurs",
    everywhereWhy: "Les ordinateurs connectés le restent. Vous les déconnectez plus haut.",
    signOutEverywhere: "Se déconnecter partout",
    delete: "Supprimer votre compte",
    deleteWhy: "Vos sites et leurs versions restent dans leurs équipes.",
    toDelete: "Supprimer…",
    administrator:
      "Vous êtes administrateur. Un autre administrateur doit y mettre fin avant que vous puissiez supprimer votre compte.",

    asked: "Qui demande",
    computer: "Ordinateur",
    site: "Site",
    allSites: "Tous vos sites",
    team: "Équipe",
    signedInAs: "Connecté avec",
    itCan: "Il peut",
    itCannot: "Il ne peut pas",

    connect: (computer) => `Laisser ${computer} travailler sur tous vos sites ?`,
    access: "Ce qu'il peut faire",
    asYou: "La commande pakshi sur cet ordinateur peut alors faire ce que vous pouvez.",
    can: [
      "Déployer les sites de vos équipes, et revenir à une version précédente",
      "Changer leurs secrets, importer du contenu, et s'y connecter comme visiteur",
      "Là où vous êtes responsable : copier toutes les données, changer les domaines, nommer des propriétaires dans Studio, et supprimer des sites",
    ],
    ratherOneSite: "C'est pour un agent qui construit un seul site ?",
    ratherOneSiteWhy:
      "Alors ne continuez pas ici. Copiez la commande sur la page de ce site. Sa connexion ne vaut que pour ce site, et peut se limiter aux aperçus.",
    onlyYou: "Ne continuez que si vous venez de lancer npx pakshi login vous-même.",
    allow: "L'autoriser et afficher le code",
    no: "Non, aller à mes sites",

    connectSite: (computer, site) => `Laisser ${computer} travailler sur ${site} ?`,
    accessWhy: "Choisissez jusqu'où il peut aller",
    accesses: {
      preview: "Construire et prévisualiser",
      production: "Construire, prévisualiser et mettre en production",
    },
    accessHints: {
      preview: "Vous regardez chaque build, et vous le publiez vous-même.",
      production:
        "Les visiteurs reçoivent ce qu'il déploie, à tout moment et sans vous le redemander.",
    },
    canWith: {
      preview: ["Envoyer des builds, et créer des aperçus avec leurs propres données"],
      production: [
        "Envoyer des builds, et créer des aperçus avec leurs propres données",
        "Changer ce que les visiteurs reçoivent, avec une nouvelle version ou une précédente",
        "Déployer du code qui lit et change toutes les données du site",
      ],
    },
    never: {
      preview: [
        "Changer ce que les visiteurs reçoivent",
        "Publier du contenu, nommer des propriétaires dans Studio, ou changer les secrets, les domaines ou l'équipe",
      ],
      production: [
        "Publier du contenu, nommer des propriétaires dans Studio, ou changer les secrets, les domaines ou l'équipe",
      ],
    },
    allowTo: {
      preview: "Autoriser les aperçus et afficher le code",
      production: "Autoriser la mise en production et afficher le code",
    },
    onlyYours: "Ne continuez que si vous ou votre agent venez de demander cette connexion.",
    onlyLogin: "Ceci limite la connexion, pas l'ordinateur",
    onlyLoginWhy:
      "Ce qui tourne sur l'ordinateur peut aussi utiliser toute autre connexion ou clé de déploiement qui s'y trouve. Donnez à un agent un espace de travail qui n'a que cette connexion.",
    alsoAccount: (computer) =>
      `Un ordinateur nommé ${computer} a une connexion pour tous vos sites`,
    alsoAccountWhy:
      "Si c'est celui-ci, ce qui y tourne peut utiliser cette autre connexion, et votre choix ici ne limite rien. Déconnectez-la d'abord, ou donnez à un agent un espace de travail qui n'a que cette connexion.",

    code: (computer) => `Tapez ce code sur ${computer}`,
    codeFacts: "Il fonctionne une seule fois, et pendant dix minutes.",
    yourCode: "Votre code",
    copyCode: "Copier le code",
    typeInTerminal:
      "Tapez-le dans le terminal où vous avez lancé npx pakshi login. Ne le donnez à personne qui le demande.",
    typeThere:
      "Tapez-le là où la commande a affiché votre lien, ou donnez-le à votre agent qui vous a envoyé le lien. Ne le donnez à personne d'autre.",
    afterwards: {
      preview: (site) =>
        `L'ordinateur peut alors créer des aperçus de ${site}. Ils arrivent sur la page Aperçus du site, où vous publiez celui que vous voulez.`,
      production: (site) =>
        `L'ordinateur peut alors créer des aperçus de ${site}, et le mettre en production. La page Versions du site montre chaque fois.`,
    },
    afterwardsAll: "L'ordinateur peut alors travailler sur tous vos sites.",
    endIt:
      "Vous pouvez mettre fin à cette connexion à tout moment, sous Ordinateurs connectés sur la page de votre compte.",
    toComputers: "Ordinateurs connectés",
    toSite: (site) => `Ouvrir ${site}`,
    toSites: "Ouvrir mes sites",

    noSite: "Ce site n'est pas ici pour vous",
    noSiteWhy: (site, email) => `${email} ne peut pas travailler sur ${site}`,
    noSiteHelp:
      "Personne n'a créé de site de ce nom, ou vous n'êtes pas dans son équipe. Vérifiez le lien, ou connectez-vous avec une autre adresse.",
    incomplete: "Ce lien n'est pas complet",
    incompleteWhy: "Copiez tout le lien que la commande a affiché",
    incompleteHelp: "Si vous ne le trouvez plus, relancez la commande. Elle en affiche un nouveau.",
  },
});
