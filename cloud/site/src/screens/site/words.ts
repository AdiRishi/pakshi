import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    production: "Production",
    allReleases: "All releases",
    releaseLabel: "Release",
    build: "Build",
    publishedBy: "Published by",
    publishedAt: "Published",
    details: "Details",
    toReview: "Previews to review",
    attention: "Needs attention",
    waits: "Waiting for you",
    waitsForThem: "Waiting for their reply",
    broken: "Problem",

    openSite: "Open the site",
    openStudio: "Open Studio",
    becomeOwner: "Become an owner in Studio",
    ownerLink: "Make a link for an owner…",
    ownerTitle: "A link for an owner",
    ownerWhy:
      "With it, somebody becomes an owner in the site's Studio, or chooses a new password there. It works once. The owners who are there already get an email about it.",
    ownerEmail: "Their email address",
    ownerMake: "Make the link",
    ownerDone: "Give this link only to them",
    copyLink: "Copy the link",

    address: "Address",
    studio: "Studio",
    organization: "Organization",
    place: "Data near",
    version: "Version of Pakshi",
    nobody: "Publisher unknown",

    isOld: "This page couldn't be refreshed. Pakshi will try again automatically.",
    spreading: "Some visitors may see the previous release for up to a minute.",
    offline: {
      now: (by: string | null) =>
        by ? `${by} took this site offline` : "This site was taken offline",
      why: "Visitors can't open the site. Its data, files and Studio are kept.",
      end: "Put it online again",
      endAsk: (site: string) => `Put ${site} online again?`,
      endWhy: "Visitors get the release that was live before.",
    },
    paused: {
      now: (by: string | null) =>
        by ? `${by} paused deployments` : "Deployments of this site are paused",
      why: "Nobody can preview or deploy this site until an owner allows it. The site isn't online.",
      end: "Allow deployments",
      endAsk: (site: string) => `Allow deployments of ${site} again?`,
      endWhy: "The organization can preview and deploy it again. This doesn't put anything online.",
    },
    deletedNow: (by: string | null) => (by ? `${by} deleted this site` : "This site was deleted"),
    deletedWhy: (day: string) => `Visitors can't open the site. Its data will be deleted ${day}.`,
    bringBack: "Bring it back",
    bringBackAsk: (site: string) => `Bring ${site} back?`,
    bringBackWhy: "Its data is kept. If the site was online before, visitors can open it again.",
    running: {
      launch: "The first release is on its way",
      release: "A release is on its way",
      restore: "Preparing to restore a backup",
      pause: "Deployments are being paused",
      offline: "The site is going offline",
      delete: "The site is being deleted",
      other: "A change is on its way",
    },
    lastAttempt: "Latest attempt",
    refused: "Refused",
    buildOf: (build: string) => `Build ${build}`,
    notPublished: (what: string) => `${what} wasn't published`,
    notRolledBack: (release: number) => `The rollback to release ${release} was refused`,
    waitsFor: (what: string, secrets: string) => `${what} is waiting for ${secrets}`,
    stillGet: (release: number) => `Visitors still get release ${release}.`,
    stillNothing: "Nothing is online yet.",
    goesOnItself: "This build goes online automatically once the missing secrets are saved.",
    addSecrets: (count: number): string => (count === 1 ? "Add the secret" : "Add the secrets"),
    tryAgain: "Try again…",
    keepRelease: (release: number) => `Keep release ${release}`,
    dontPublish: "Don't publish it",
    trouble: "Pakshi can't update this site now",
    troubleFor: "Ask an administrator to look at it.",
    recordDiffers:
      'This site\'s record doesn\'t match what Cloudflare has, so nothing was changed. That can happen after this console was restored from a backup. "Keep the live version" updates the record. "Apply the site record" changes the site.',
    runtimeDiffers:
      'The Runtime doesn\'t match the live release. Choose "Apply the site record" to deploy the recorded release again.',
    missingOnCloudflare: (things: string) =>
      `Something this site needs is missing on Cloudflare: ${things}. "Apply the site record" creates what is missing. It doesn't bring back lost data.`,
    keepLive: "Keep the live version",
    keepLiveAsk: (site: string) => `Keep the live version of ${site}?`,
    keepLiveWhy:
      "Pakshi updates the site's record to match what is online now. Nothing changes for visitors.",
    makeAgain: "Apply the site record",
    makeAgainAsk: (site: string) => `Apply the record of ${site}?`,
    makeAgainWhy:
      "The recorded release replaces any newer one. If the record says offline or has no release, the site goes offline. If it says deleted, the site goes offline and Pakshi schedules its data for permanent deletion. Pakshi recreates missing resources on Cloudflare but cannot recover lost data.",
    needsOwner: "Studio needs an owner",
    needsOwnerWhy:
      "Visitors can use the site, but nobody can change its content. This message stays until somebody opens the owner link.",
    needsOwnerFor:
      "Nobody can change its content. Ask an organization owner to choose a Studio owner.",
    domainWaits: (domain: string) => `${domain} isn't ready yet`,
    domainWaitsWhy:
      "Its DNS records or its certificate aren't ready. Visitors can't open the site there yet.",
    upgrade: (version: string) => `This site couldn't get version ${version} of Pakshi`,
    upgradeWhy: "The site keeps its current version. Nothing changes for visitors.",
    stopped: (domain: string) => `${domain} no longer leads to this site`,
    stoppedWhy: (host: string) =>
      `Its emails and payments now lead to ${host}, where the site works. The Domains page shows what to fix.`,
    toDomains: "Check the domain",
    offered: (organization: string) => `Offered to ${organization}`,
    offeredWhy: (to: string, from: string) =>
      `An owner of ${to} can accept or decline it. Until then it stays in ${from}, and you can withdraw the offer.`,
    keepIt: "Withdraw the offer",
    restoring: "This site is waiting for the rest of a backup",
    restoringWhy:
      "Nobody can open the site or its Studio until all the data is restored. If the restore stopped, run this command again with the same folder. It continues where it stopped.",
    copyCommand: "Copy the command",
    rewindWaits: "The records haven't been taken back yet",
    rewindWaitsWhy: (moment: string) =>
      `They will go back to ${moment} once the site is online again.`,
    rewindFailed: "The records couldn't be taken back",
    rewindFailedWhy: (moment: string) =>
      `They should have gone back to ${moment}. They are as they were before.`,
    rewound: "The records were taken back",
    rewoundWhy: (done: string, to: string) => `They went back to ${to}. This was done ${done}.`,
    undoRewind: "Undo",
    undoRewindAsk: "Undo taking the records back?",
    undoRewindWhy:
      "The site gets back the records from before. Everything saved since they were taken back is removed.",
    cantPay: "Nobody can pay yet",
    cantPayWhy: (keys: string, companies: string) =>
      `The site is online without ${keys}. Once these secrets are set, people can pay with ${companies}. You don't need to deploy again.`,
    setThem: "Add the secrets",

    launch: "Get it online",
    launchWhy: "From an empty folder to the first release.",
    done: "Done",
    nextStep: "Next",
    agent: "Connect the agent that builds it",
    agentDone: "The site has a build.",
    agentWhy:
      "The agent runs this in the folder of the website. Give it a workspace with a home directory of its own, without another login or a deploy key.",
    agentAccess:
      "The command prints a link for your browser. There you choose whether the agent may only build and preview this site, or also deploy it to production. Each build that it previews comes to this page, with a link of its own.",
    ownerLater: "After the first release, an owner can make the link for the owner of Studio here.",
    start: "Deploy it yourself",
    startSummary: "From a terminal, in the folder of the website",
    reviewStep: "Review a preview",
    reviewStepWhy:
      "Each preview has its own link, data, Studio and test inbox. Try the site there before visitors get it.",
    publishStep: "Publish the build that you reviewed",
    publishStepWhy:
      "Visitors get exactly the files of that preview. Missing secrets are asked for first.",
    ownerStep: "Take over its Studio",
    startLogin: "Let this computer work on all your sites. You need this once.",
    startDeploy: (site: string) =>
      `Deploy. When it asks where the site should run, choose Pakshi Cloud and ${site}.`,
    startOwner:
      "After the first release, you become the owner of Studio with a link on this page. A deployment from your terminal ends with the same link.",
    elsewhere: "Go on with it on another computer",
    elsewhereWhy: "This gets the source of the live release, without secrets.",

    happened: "Recent activity",
    earlier: "Earlier",
    newest: "The newest",
    withKey: (by: string, key: string) => `${by}, with the deploy key ${key}`,

    releases: "Releases",
    releasesWhy: "What visitors got, the newest first.",
    release: (number: number) => `Release ${number}`,
    source: "Source commit",
    noSource: "Not saved",
    getSource: "Get this source",
    when: "When",
    who: "Who",
    what: "What changed",
    live: "Online now",
    back: "Roll back…",
    busy: (site: string) =>
      `Another change to ${site} is running. Wait until it finishes, then look again.`,
    backTo: (number: number) => `Roll back to release ${number}`,
    goesBackTo: "Rolls back to",
    dataLabel: "Data",
    dataStays: "Stays as it is, with everything entered since",
    ifUnsafe: "Safety check",
    ifUnsafeWhy:
      "Pakshi first checks that release against today's data and unfinished jobs. If something would break, nothing changes and this page says what to fix.",
    backAsk: (number: number) => `Roll back to release ${number}?`,
    backWhy: "Visitors get that release within a minute.",
    wentBack: (number: number) => `The same as release ${number}`,
    first: "The first release",
    noStory: {
      no_source:
        "The files can't be compared, because the source of this release or the one before wasn't saved.",
      too_many: "The files can't be compared, because the site has more than 1,000.",
    },
    noStoryYet:
      "The files haven't been compared with the release before yet. Look again in a minute.",
    nothing: "The same source, built again",
    files: (count: number, names: string) =>
      `${count === 1 ? "1 file" : `${count} files`}: ${names}`,
    more: (count: number) => `and ${count} more`,
    changes: { added: "New", changed: "Changed", deleted: "Deleted" },
    noReleases: "No release yet",
    noReleasesWhy: "Every release appears here, with what changed and a way to roll back to it.",

    takeTitle: (site: string, organization: string) => `Move ${site} to ${organization}?`,
    offer: "The offer",
    takeFrom: "From",
    takeTo: "To",
    takeBy: "Offered by",
    takeWhen: "Offered",
    takeStays: "What stays",
    takeOnline: (host: string) =>
      `The site stays online at ${host}, with its data, files, domains and secrets.`,
    takeOffline: "It isn't online now. Its data, files, domains and secrets stay.",
    takeSource: "Your organization can get the source of its releases and deploy it.",
    takeStudio:
      "The staff in its Studio stay. Moving the site doesn't add or remove anybody there.",
    takeEnds: "What ends",
    takeAccess: (organization: string) => `${organization} can't open or deploy it here any more.`,
    takeKeys: "Its deploy keys and its previews.",
    take: "Accept",
    decline: "Decline",
    declineAsk: (site: string) => `Decline ${site}?`,
    declineWhy: (organization: string, by: string) =>
      `It stays in ${organization} as it is. ${by} gets an email about it.`,
    noOffer: "Nobody offers you this site",
    noOfferWhy:
      "Only an owner of the organization that gets it can accept it. The offer is also gone once somebody accepted it, declined it or took it back.",
  },
  fr: {
    production: "Production",
    allReleases: "Toutes les versions",
    releaseLabel: "Version",
    build: "Build",
    publishedBy: "Publiée par",
    publishedAt: "Publiée",
    details: "Détails",
    toReview: "Aperçus à examiner",
    attention: "À voir",
    waits: "Vous attend",
    waitsForThem: "Attend leur réponse",
    broken: "Problème",

    openSite: "Ouvrir le site",
    openStudio: "Ouvrir Studio",
    becomeOwner: "Devenir propriétaire dans Studio",
    ownerLink: "Créer un lien pour un propriétaire…",
    ownerTitle: "Un lien pour un propriétaire",
    ownerWhy:
      "Avec ce lien, quelqu'un devient propriétaire dans le Studio du site, ou y choisit un nouveau mot de passe. Il fonctionne une fois. Les propriétaires déjà présents reçoivent un e-mail.",
    ownerEmail: "Son adresse e-mail",
    ownerMake: "Créer le lien",
    ownerDone: "Ne donnez ce lien qu'à cette personne",
    copyLink: "Copier le lien",

    address: "Adresse",
    studio: "Studio",
    organization: "Organisation",
    place: "Données près de",
    version: "Version de Pakshi",
    nobody: "Auteur inconnu",

    isOld: "Cette page n'a pas pu être actualisée. Pakshi réessaiera automatiquement.",
    spreading: "Certains visiteurs peuvent voir la version précédente pendant une minute au plus.",
    offline: {
      now: (by) => (by ? `${by} a mis ce site hors ligne` : "Ce site a été mis hors ligne"),
      why: "Les visiteurs ne peuvent pas ouvrir le site. Ses données, ses fichiers et son Studio sont conservés.",
      end: "Remettre en ligne",
      endAsk: (site) => `Remettre ${site} en ligne ?`,
      endWhy: "Les visiteurs retrouvent la version qu'ils avaient avant.",
    },
    paused: {
      now: (by) =>
        by ? `${by} a mis les déploiements en pause` : "Les déploiements de ce site sont en pause",
      why: "Personne ne peut prévisualiser ni déployer ce site tant qu'un propriétaire ne l'autorise pas. Le site n'est pas en ligne.",
      end: "Autoriser les déploiements",
      endAsk: (site) => `Autoriser de nouveau les déploiements de ${site} ?`,
      endWhy:
        "L'organisation peut de nouveau le prévisualiser et le déployer. Ceci ne met rien en ligne.",
    },
    deletedNow: (by) => (by ? `${by} a supprimé ce site` : "Ce site est supprimé"),
    deletedWhy: (day) =>
      `Les visiteurs ne peuvent pas ouvrir le site. Ses données seront supprimées ${day}.`,
    bringBack: "Le faire revenir",
    bringBackAsk: (site) => `Faire revenir ${site} ?`,
    bringBackWhy:
      "Ses données sont conservées. Si le site était en ligne avant, les visiteurs peuvent de nouveau l'ouvrir.",
    running: {
      launch: "La première version est en route",
      release: "Une version est en route",
      restore: "Préparation pour les données d'une sauvegarde",
      pause: "Les déploiements sont mis en pause",
      offline: "Le site est mis hors ligne",
      delete: "Le site est supprimé",
      other: "Un changement est en route",
    },
    lastAttempt: "Dernier essai",
    refused: "Refusé",
    buildOf: (build) => `Build ${build}`,
    notPublished: (what) => `Pas publié : ${what}`,
    notRolledBack: (release) => `Le retour à la version ${release} a été refusé`,
    waitsFor: (what, secrets) => `${what} attend ${secrets}`,
    stillGet: (release) => `Les visiteurs ont toujours la version ${release}.`,
    stillNothing: "Rien n'est encore en ligne.",
    goesOnItself:
      "Ce build est mis en ligne automatiquement quand les secrets manquants sont enregistrés.",
    addSecrets: (count) => (count === 1 ? "Ajouter le secret" : "Ajouter les secrets"),
    tryAgain: "Réessayer…",
    keepRelease: (release) => `Garder la version ${release}`,
    dontPublish: "Ne pas le publier",
    trouble: "Pakshi ne peut pas mettre à jour ce site maintenant",
    troubleFor: "Demandez à un administrateur de regarder.",
    recordDiffers:
      'La fiche de ce site ne correspond pas à ce qu\'il y a chez Cloudflare, donc rien n\'a été changé. Cela peut arriver quand cette console a été restaurée à partir d\'une sauvegarde. "Garder la version en ligne" met à jour la fiche. "Appliquer la fiche du site" modifie le site.',
    runtimeDiffers:
      'Le Runtime ne correspond pas à la version en ligne. Choisissez "Appliquer la fiche du site" pour déployer à nouveau la version de la fiche.',
    missingOnCloudflare: (things) =>
      `Il manque chez Cloudflare quelque chose dont ce site a besoin : ${things}. "Appliquer la fiche du site" crée ce qui manque. Les données perdues ne reviennent pas.`,
    keepLive: "Garder la version en ligne",
    keepLiveAsk: (site) => `Garder la version en ligne de ${site} ?`,
    keepLiveWhy:
      "Pakshi met à jour la fiche du site selon ce qui est en ligne maintenant. Rien ne change pour les visiteurs.",
    makeAgain: "Appliquer la fiche du site",
    makeAgainAsk: (site) => `Appliquer la fiche de ${site} ?`,
    makeAgainWhy:
      "La version de la fiche remplace toute version plus récente. Si la fiche indique que le site est hors ligne ou ne contient aucune version, le site est mis hors ligne. Si elle indique que le site a été supprimé, Pakshi le met hors ligne et programme la suppression définitive de ses données. Pakshi recrée les ressources manquantes chez Cloudflare sans récupérer les données perdues.",
    needsOwner: "Studio a besoin d'un propriétaire",
    needsOwnerWhy:
      "Les visiteurs peuvent utiliser le site, mais personne ne peut changer son contenu. Ceci reste ici tant que personne n'a ouvert le lien.",
    needsOwnerFor:
      "Personne ne peut changer son contenu. Demandez à un propriétaire de l'organisation de choisir un propriétaire de Studio.",
    domainWaits: (domain) => `${domain} n'est pas encore prêt`,
    domainWaitsWhy:
      "Ses enregistrements DNS ou son certificat manquent. Les visiteurs n'y trouvent pas le site.",
    upgrade: (version) => `Ce site n'a pas pu recevoir la version ${version} de Pakshi`,
    upgradeWhy: "Il garde la version qu'il a, et les visiteurs ne remarquent rien.",
    stopped: (domain) => `${domain} ne montre plus ce site`,
    stoppedWhy: (host) =>
      `Ses e-mails et ses paiements mènent maintenant à ${host}, où le site fonctionne. La page Domaines montre ce qu'il faut corriger.`,
    toDomains: "Voir le domaine",
    offered: (organization) => `Proposé à ${organization}`,
    offeredWhy: (to, from) =>
      `Un propriétaire de ${to} peut l'accepter ou le refuser. D'ici là, il reste dans ${from}, et vous pouvez retirer l'offre.`,
    keepIt: "Retirer l'offre",
    restoring: "Ce site attend le reste d'une sauvegarde",
    restoringWhy:
      "Tant que toutes les données ne sont pas là, personne ne peut ouvrir le site ni son Studio. Si la restauration s'est arrêtée, relancez-la avec le même dossier, et elle continue.",
    copyCommand: "Copier la commande",
    rewindWaits: "Les données ne sont pas encore revenues en arrière",
    rewindWaitsWhy: (moment) =>
      `Elles reviennent à ${moment} quand le site est de nouveau en ligne.`,
    rewindFailed: "Les données n'ont pas pu revenir en arrière",
    rewindFailedWhy: (moment) => `Elles auraient dû revenir à ${moment}. Elles sont comme avant.`,
    rewound: "Les données sont revenues en arrière",
    rewoundWhy: (done, to) => `Depuis ${done}, elles sont comme elles étaient ${to}.`,
    undoRewind: "Annuler ceci",
    undoRewindAsk: "Annuler le retour en arrière des données ?",
    undoRewindWhy:
      "Le site retrouve les données d'avant. Tout ce qui a été enregistré depuis le retour en arrière est supprimé.",
    cantPay: "Personne ne peut encore payer",
    cantPayWhy: (keys, companies) =>
      `Le site est en ligne sans ${keys}. Quand ces secrets sont enregistrés, on peut payer avec ${companies}. Pas besoin de déployer à nouveau.`,
    setThem: "Ajouter les secrets",

    launch: "Le mettre en ligne",
    launchWhy: "D'un dossier vide à la première version.",
    done: "Fait",
    nextStep: "Ensuite",
    agent: "Connecter l'agent qui le construit",
    agentDone: "Le site a un build.",
    agentWhy:
      "L'agent lance ceci dans le dossier du site. Donnez-lui un espace de travail avec son propre dossier personnel, sans autre connexion ni clé de déploiement.",
    agentAccess:
      "La commande affiche un lien pour votre navigateur. Vous y choisissez si l'agent peut seulement construire et prévisualiser ce site, ou aussi le mettre en production. Chaque build qu'il prévisualise arrive sur cette page, avec son propre lien.",
    ownerLater:
      "Après la première version, un propriétaire peut créer ici le lien pour le propriétaire de Studio.",
    start: "Le déployer vous-même",
    startSummary: "Depuis un terminal, dans le dossier du site",
    reviewStep: "Examiner un aperçu",
    reviewStepWhy:
      "Chaque aperçu a son lien, ses données, son Studio et sa boîte de test. Essayez-y le site avant les visiteurs.",
    publishStep: "Publier le build que vous avez examiné",
    publishStepWhy:
      "Les visiteurs reçoivent exactement les fichiers de cet aperçu. Les secrets manquants sont demandés d'abord.",
    ownerStep: "Reprendre son Studio",
    startLogin: "Autorisez cet ordinateur à travailler sur tous vos sites. Une seule fois suffit.",
    startDeploy: (site) =>
      `Déployez. Quand la commande demande où mettre le site, choisissez Pakshi Cloud et ${site}.`,
    startOwner:
      "Après la première version, vous devenez propriétaire de Studio avec un lien sur cette page. Un déploiement depuis votre terminal se termine par le même lien.",
    elsewhere: "Continuer sur un autre ordinateur",
    elsewhereWhy: "Ceci donne le code source de la version en ligne, sans les secrets.",

    happened: "Activité récente",
    earlier: "Plus tôt",
    newest: "Le plus récent",
    withKey: (by, key) => `${by}, avec la clé de déploiement ${key}`,

    releases: "Versions",
    releasesWhy: "Ce que les visiteurs ont reçu, le plus récent d'abord.",
    release: (number) => `Version ${number}`,
    source: "Commit source",
    noSource: "Pas enregistré",
    getSource: "Obtenir ce code source",
    when: "Quand",
    who: "Qui",
    what: "Ce qui a changé",
    live: "En ligne",
    back: "Revenir…",
    busy: (site) =>
      `Un autre changement est en route pour ${site}. Attendez qu'il soit terminé, puis regardez de nouveau.`,
    backTo: (number) => `Revenir à la version ${number}`,
    goesBackTo: "Revient à",
    dataLabel: "Données",
    dataStays: "Restent comme elles sont, avec tout ce qui a été saisi depuis",
    ifUnsafe: "Vérification",
    ifUnsafeWhy:
      "Pakshi vérifie d'abord cette version avec les données et les tâches en cours. Si quelque chose devait casser, rien ne change et cette page dit quoi corriger.",
    backAsk: (number) => `Revenir à la version ${number} ?`,
    backWhy: "Les visiteurs la retrouvent en moins d'une minute.",
    wentBack: (number) => `La même que la version ${number}`,
    first: "La première",
    noStory: {
      no_source:
        "Les fichiers ne peuvent pas être comparés, car le code source de cette version ou de la précédente n'a pas été enregistré.",
      too_many: "Les fichiers ne peuvent pas être comparés, car le site en a plus de 1 000.",
    },
    noStoryYet:
      "Les fichiers n'ont pas encore été comparés avec la version précédente. Regardez de nouveau dans une minute.",
    nothing: "Le même code source, construit à nouveau",
    files: (count, names) => `${count === 1 ? "1 fichier" : `${count} fichiers`} : ${names}`,
    more: (count) => `et ${count} de plus`,
    changes: { added: "Nouveau", changed: "Modifié", deleted: "Supprimé" },
    noReleases: "Aucune version pour l'instant",
    noReleasesWhy:
      "Chaque build que les visiteurs reçoivent est ici, avec ce qui a changé et un moyen d'y revenir.",

    takeTitle: (site, organization) => `Donner ${site} à ${organization} ?`,
    offer: "L'offre",
    takeFrom: "De",
    takeTo: "À",
    takeBy: "Proposé par",
    takeWhen: "Proposé",
    takeStays: "Ce qui reste",
    takeOnline: (host) =>
      `Le site reste en ligne à ${host}, avec ses données, ses fichiers, ses domaines et ses secrets.`,
    takeOffline:
      "Il n'est pas en ligne maintenant. Ses données, ses fichiers, ses domaines et ses secrets restent.",
    takeSource: "Votre organisation peut obtenir le code source de ses versions et le déployer.",
    takeStudio: "L'équipe de son Studio reste. Donner le site n'y ajoute et n'y retire personne.",
    takeEnds: "Ce qui prend fin",
    takeAccess: (organization) => `${organization} ne peut plus l'ouvrir ni le déployer ici.`,
    takeKeys: "Ses clés de déploiement et ses aperçus.",
    take: "Accepter",
    decline: "Refuser",
    declineAsk: (site) => `Refuser ${site} ?`,
    declineWhy: (organization, by) =>
      `Il reste dans ${organization} comme il est. ${by} reçoit un e-mail.`,
    noOffer: "Personne ne vous propose ce site",
    noOfferWhy:
      "Seul un propriétaire de l'organisation qui le reçoit peut l'accepter. La proposition disparaît aussi quand quelqu'un l'a acceptée, refusée ou retirée.",
  },
});
