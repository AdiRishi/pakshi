import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "Your account",
    name: "Name",
    nameHint: "Your colleagues see this instead of your address.",
    signedInWith: (email: string) => `You sign in with ${email}. We also send emails there.`,
    newAddress: "Change address",

    computers: "Connected computers",
    computersWhy: (days: number) =>
      `These computers can use the pakshi command with the access shown. A computer is disconnected after ${days} days without use.`,
    noComputers: "No computers yet. Connect one to use the pakshi command with your sites.",
    connectOne: "Connect a computer",
    connectWhy: "Run this command on the computer. It prints a link where you approve its access.",
    connectAgent:
      "If an agent builds only one site, run npx pakshi login --project with the address of that site's page here. That sign-in is limited to the site.",
    copyCommand: "Copy the command",
    lastUsed: (when: string) => `Last used ${when}`,
    disconnect: "Disconnect",
    disconnectAsk: (computer: string) => `Disconnect ${computer}?`,
    disconnectWhy: (access: string) =>
      `This access ends: ${access} Other sign-ins on the computer stay.`,

    passkeys: "Passkeys",
    passkeysWhy:
      "Sign in with your fingerprint, face or device PIN instead of a code by email. If you lose a device, delete its passkey and sign out everywhere.",
    addPasskey: "Add a passkey",
    passkeyAdded: "This device now has a passkey.",
    /** Such as "Chrome on Android". A browser can keep quiet about both. */
    passkeyOn: (browser: string | null, system: string | null) =>
      [browser ?? "A browser", system].filter(Boolean).join(" on "),
    addedAt: (when: string) => `Added ${when}`,
    passkeyElsewhere: (host: string) => `Works only at ${host}.`,
    deletePasskey: "Delete",
    deletePasskeyAsk: (name: string) => `Delete the passkey of ${name}?`,
    deletePasskeyWhy: "You can still sign in with a code by email.",

    language: "Language",
    languageWhy: "Show this console in",
    languages: { en: "English", fr: "Français" },
    notSaved: "The language wasn't saved. Try again in a minute.",

    leaving: "Signing out",
    here: "This browser",
    signOut: "Sign out",
    everywhere: "All browsers",
    everywhereWhy: "This doesn't disconnect your computers. Disconnect them above.",
    signOutEverywhere: "Sign out everywhere",
    delete: "Delete your account",
    deleteWhy: "Your sites and releases stay with their organizations.",
    leaveFirst:
      "Leave each organization before deleting your account. If you are the only owner, make another member an owner first.",
    toDelete: "Delete…",
    administrator:
      "You are an administrator. Another administrator has to remove that role before you can delete your account.",

    asked: "Request",
    computer: "Computer",
    site: "Site",
    allSites: "All your sites",
    organization: "Organization",
    signedInAs: "Signed in as",
    itCan: "It can",
    itCannot: "It can't",
    codeRisk: "What deployed code can do",
    codeRiskWhy:
      "Code it deploys can read and change all data of the site, even though this sign-in can't open that data itself. Allow this only for a developer or agent you trust with the data.",

    connect: (computer: string) => `Let ${computer} access all your sites?`,
    access: "Access",
    asYou: "The pakshi command on this computer will have the same access as you.",
    can: [
      "Deploy your organizations' sites and roll back releases",
      "Change site secrets, import content, and sign in to a site as a visitor",
      "For organizations you own: copy all data, change domains, create Studio owners, and delete sites",
    ],
    ratherOneSite: "Is this for an agent that builds one site?",
    ratherOneSiteWhy:
      "Then cancel, and run npx pakshi login --project with the address of that site's page. That sign-in works for one site, and you can limit it to previews.",
    onlyYou: "Only continue if you just ran npx pakshi login yourself.",
    allow: "Allow access and show the code",
    no: "Cancel",

    connectSite: (computer: string, site: string) => `Let ${computer} access ${site}?`,
    accessWhy: "Choose access for this computer",
    accesses: {
      preview: "Build and preview",
      production: "Build, preview and deploy to production",
    },
    accessHints: {
      preview: "You review each preview and publish it yourself.",
      production: "It can deploy to visitors at any time, without asking you again.",
    },
    canWith: {
      preview: ["Upload builds, and create and end previews, which have their own data"],
      production: [
        "Upload builds, and create and end previews, which have their own data",
        "Deploy new releases to production",
      ],
    },
    never: {
      preview: [
        "Deploy to production or roll back releases",
        "Publish content, create Studio owners, or change secrets, domains or the organization",
      ],
      production: [
        "Roll back releases",
        "Publish content, create Studio owners, or change secrets, domains or the organization",
      ],
    },
    allowTo: {
      preview: "Allow previews and show the code",
      production: "Allow deployment and show the code",
    },
    onlyYours: "Only continue if you or your agent just requested this sign-in.",
    onlyLogin: "This limits the sign-in, not the computer",
    onlyLoginWhy:
      "Anything that runs on the computer can also use other sign-ins and deploy keys it finds there. Give an agent a workspace that has only this sign-in.",
    alsoAccount: (computer: string) =>
      `A computer named ${computer} already has access to all your sites`,
    alsoAccountWhy:
      "If it is the same computer, anything that runs there can use that access instead, and your choice here limits nothing. Disconnect it first, or give the agent a workspace that has only this sign-in.",

    code: (computer: string) => `Enter this code on ${computer}`,
    codeFacts: "The code works once and expires after ten minutes.",
    yourCode: "Your code",
    copyCode: "Copy the code",
    typeInTerminal:
      "Enter it in the terminal where you ran npx pakshi login. Don't give it to anyone who asks for it.",
    typeThere:
      "Enter it where the command printed your link, or give it to the agent that sent you the link. Don't give it to anyone else.",
    afterwards: {
      preview: (site: string) =>
        `The computer can then create previews of ${site}. Review them on the site's Previews page, and publish the one you want.`,
      production: (site: string) =>
        `The computer can then create previews of ${site} and deploy it to production. The site's Releases page lists each release.`,
    },
    afterwardsAll: "The computer can then use the pakshi command with all your sites.",
    endIt: "You can disconnect the computer at any time on your account page.",
    toComputers: "Connected computers",
    toSite: (site: string) => `Open ${site}`,
    toSites: "Open my sites",

    noSite: "You can't open this site",
    noSiteWhy: (site: string, email: string) => `${email} has no access to ${site}`,
    noSiteHelp:
      "The site may not exist, or you may not be in its organization. Check the link, or sign in with a different address.",
    incomplete: "This link is incomplete",
    incompleteWhy: "Copy the whole link that the command printed",
    incompleteHelp: "If you can't find it, run the command again to get a new link.",
  },
  fr: {
    title: "Votre compte",
    name: "Nom",
    nameHint: "Vos collègues voient ce nom à la place de votre adresse.",
    signedInWith: (email) =>
      `Vous vous connectez avec ${email}. Nous y envoyons aussi nos e-mails.`,
    newAddress: "Changer d'adresse",

    computers: "Ordinateurs connectés",
    computersWhy: (days) =>
      `Ces ordinateurs peuvent utiliser la commande pakshi avec l'accès indiqué. Un ordinateur est déconnecté après ${days} jours sans utilisation.`,
    noComputers:
      "Aucun ordinateur pour l'instant. Connectez-en un pour utiliser la commande pakshi avec vos sites.",
    connectOne: "Connecter un ordinateur",
    connectWhy:
      "Lancez cette commande sur l'ordinateur. Elle affiche un lien où vous autorisez son accès.",
    connectAgent:
      "Si un agent ne construit qu'un seul site, lancez npx pakshi login --project avec l'adresse de la page de ce site ici. Cette connexion se limite au site.",
    copyCommand: "Copier la commande",
    lastUsed: (when) => `Dernière utilisation : ${when}`,
    disconnect: "Déconnecter",
    disconnectAsk: (computer) => `Déconnecter ${computer} ?`,
    disconnectWhy: (access) =>
      `Cet accès prend fin : ${access} Les autres connexions de l'ordinateur restent.`,

    passkeys: "Clés d'accès",
    passkeysWhy:
      "Connectez-vous avec votre empreinte, votre visage ou le code de votre appareil, à la place d'un code par e-mail. Si vous perdez un appareil, supprimez sa clé d'accès et déconnectez-vous partout.",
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
    languageWhy: "Afficher cette console en",
    languages: { en: "English", fr: "Français" },
    notSaved: "La langue n'a pas été enregistrée. Réessayez dans une minute.",

    leaving: "Déconnexion",
    here: "Ce navigateur",
    signOut: "Se déconnecter",
    everywhere: "Tous les navigateurs",
    everywhereWhy: "Ceci ne déconnecte pas vos ordinateurs. Déconnectez-les plus haut.",
    signOutEverywhere: "Se déconnecter partout",
    delete: "Supprimer votre compte",
    deleteWhy: "Vos sites et leurs versions restent dans leurs organisations.",
    leaveFirst:
      "Quittez chaque organisation avant de supprimer votre compte. Si vous en êtes le seul propriétaire, nommez d’abord un autre membre propriétaire.",
    toDelete: "Supprimer…",
    administrator:
      "Vous êtes administrateur. Un autre administrateur doit retirer ce rôle avant que vous puissiez supprimer votre compte.",

    asked: "Demande",
    computer: "Ordinateur",
    site: "Site",
    allSites: "Tous vos sites",
    organization: "Organisation",
    signedInAs: "Connecté avec",
    itCan: "Il peut",
    itCannot: "Il ne peut pas",
    codeRisk: "Ce que le code déployé peut faire",
    codeRiskWhy:
      "Le code qu'il déploie peut lire et changer toutes les données du site, même si cette connexion ne peut pas les ouvrir elle-même. N'autorisez ceci que pour un développeur ou un agent à qui vous confiez ces données.",

    connect: (computer) => `Donner à ${computer} accès à tous vos sites ?`,
    access: "Accès",
    asYou: "La commande pakshi sur cet ordinateur aura le même accès que vous.",
    can: [
      "Déployer les sites de vos organisations et revenir à une version précédente",
      "Changer les secrets d'un site, importer du contenu, et s'y connecter comme visiteur",
      "Pour les organisations dont vous êtes propriétaire : copier toutes les données, changer les domaines, nommer des propriétaires dans Studio, et supprimer des sites",
    ],
    ratherOneSite: "Est-ce pour un agent qui construit un seul site ?",
    ratherOneSiteWhy:
      "Alors annulez, et lancez npx pakshi login --project avec l'adresse de la page de ce site. Cette connexion ne vaut que pour un site, et vous pouvez la limiter aux aperçus.",
    onlyYou: "Ne continuez que si vous venez de lancer npx pakshi login vous-même.",
    allow: "Autoriser l'accès et afficher le code",
    no: "Annuler",

    connectSite: (computer, site) => `Donner à ${computer} accès à ${site} ?`,
    accessWhy: "Choisissez l'accès de cet ordinateur",
    accesses: {
      preview: "Construire et prévisualiser",
      production: "Construire, prévisualiser et mettre en production",
    },
    accessHints: {
      preview: "Vous vérifiez chaque aperçu et vous le publiez vous-même.",
      production: "Il peut déployer pour les visiteurs à tout moment, sans vous le redemander.",
    },
    canWith: {
      preview: [
        "Envoyer des builds, et créer et terminer des aperçus, qui ont leurs propres données",
      ],
      production: [
        "Envoyer des builds, et créer et terminer des aperçus, qui ont leurs propres données",
        "Mettre de nouvelles versions en production",
      ],
    },
    never: {
      preview: [
        "Mettre en production ou revenir à une version précédente",
        "Publier du contenu, nommer des propriétaires dans Studio, ou changer les secrets, les domaines ou l'organisation",
      ],
      production: [
        "Revenir à une version précédente",
        "Publier du contenu, nommer des propriétaires dans Studio, ou changer les secrets, les domaines ou l'organisation",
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
    alsoAccount: (computer) => `Un ordinateur nommé ${computer} a déjà accès à tous vos sites`,
    alsoAccountWhy:
      "Si c'est le même ordinateur, ce qui y tourne peut utiliser cet accès, et votre choix ici ne limite rien. Déconnectez-le d'abord, ou donnez à l'agent un espace de travail qui n'a que cette connexion.",

    code: (computer) => `Entrez ce code sur ${computer}`,
    codeFacts: "Le code fonctionne une seule fois et expire après dix minutes.",
    yourCode: "Votre code",
    copyCode: "Copier le code",
    typeInTerminal:
      "Entrez-le dans le terminal où vous avez lancé npx pakshi login. Ne le donnez à personne qui le demande.",
    typeThere:
      "Entrez-le là où la commande a affiché votre lien, ou donnez-le à l'agent qui vous a envoyé le lien. Ne le donnez à personne d'autre.",
    afterwards: {
      preview: (site) =>
        `L'ordinateur peut alors créer des aperçus de ${site}. Vérifiez-les sur la page Aperçus du site, et publiez celui que vous voulez.`,
      production: (site) =>
        `L'ordinateur peut alors créer des aperçus de ${site} et le mettre en production. La page Versions du site indique chaque version.`,
    },
    afterwardsAll: "L'ordinateur peut alors utiliser la commande pakshi avec tous vos sites.",
    endIt: "Vous pouvez déconnecter l'ordinateur à tout moment sur la page de votre compte.",
    toComputers: "Ordinateurs connectés",
    toSite: (site) => `Ouvrir ${site}`,
    toSites: "Ouvrir mes sites",

    noSite: "Vous ne pouvez pas ouvrir ce site",
    noSiteWhy: (site, email) => `${email} n'a pas accès à ${site}`,
    noSiteHelp:
      "Le site n'existe peut-être pas, ou vous n'êtes pas dans son organisation. Vérifiez le lien, ou connectez-vous avec une autre adresse.",
    incomplete: "Ce lien est incomplet",
    incompleteWhy: "Copiez tout le lien que la commande a affiché",
    incompleteHelp:
      "Si vous ne le trouvez plus, relancez la commande pour obtenir un nouveau lien.",
  },
});
