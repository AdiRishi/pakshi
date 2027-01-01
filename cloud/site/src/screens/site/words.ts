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

    address: "Address",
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
      why: "Nobody can preview or deploy this site while deployments are paused. The site isn't online.",
      end: "Allow deployments",
      endAsk: (site: string) => `Allow deployments of ${site} again?`,
      endWhy:
        "People with permission can preview or deploy it again. This doesn't put anything online.",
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
    needsOwner: "No Studio owner at the last check",
    needsOwnerFor:
      "Check with the site's team. If Studio has never been set up, an organization owner can invite its first owner. If the last owner left, setup stays closed. If no Studio owner can act, an organization owner can request an independent review.",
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
      "Nobody can open the site or its Studio until all the data is restored. Someone with permission to restore a backup can resume it with the same folder.",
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
      "Open the link in your browser to review which of your permissions the agent can use on this site.",
    start: "Deploy it yourself",
    startSummary: "From a terminal, in the folder of the website",
    reviewStep: "Review a preview",
    reviewStepWhy:
      "Each preview has its own link, data, Studio and test inbox. Try the site there before visitors get it.",
    publishStep: "Publish the build that you reviewed",
    publishStepWhy:
      "Visitors get exactly the files of that preview. Saving missing secrets requires separate permission.",
    startLogin: "Let this computer work on all your sites. You need this once.",
    startLink: (site: string, origin: string) =>
      `Link this folder to ${site} on ${origin}. Check both values in pakshi.json and commit it.`,
    startDeploy: "Deploy the site.",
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
    what: "What changed",
    live: "Online now",
    back: "Roll back…",
    backUnknown: "Pakshi couldn't check which releases can come back",
    backUnknownWhy:
      "This page tries again every 30 seconds, and then shows where you can roll back.",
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
    noReleasesWhy: "Every release appears here with what changed.",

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
    takeSource: (live: { readonly release: number; readonly commit: string | null } | null) => {
      if (!live) return "There is no live release to download.";
      return live.commit
        ? `Pakshi saved release ${live.release} at commit ${live.commit}. An owner must grant permission to download the source.`
        : `Pakshi has no saved source for release ${live.release}. Ask the sender for the original files before accepting.`;
    },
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

    address: "Adresse",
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
      why: "Personne ne peut prévisualiser ni déployer ce site pendant la pause. Le site n'est pas en ligne.",
      end: "Autoriser les déploiements",
      endAsk: (site) => `Autoriser de nouveau les déploiements de ${site} ?`,
      endWhy:
        "Les personnes autorisées peuvent de nouveau le prévisualiser ou le déployer. Ceci ne met rien en ligne.",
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
    needsOwner: "Aucun propriétaire dans Studio lors de la dernière vérification",
    needsOwnerFor:
      "Vérifiez auprès de l'équipe du site. Si personne n'a encore configuré Studio, un propriétaire de l'organisation peut inviter le premier propriétaire de Studio. Si le dernier propriétaire est parti, la configuration initiale reste close. Si aucun propriétaire de Studio ne peut agir, un propriétaire de l’organisation peut demander une vérification indépendante.",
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
      "Tant que toutes les données ne sont pas là, personne ne peut ouvrir le site ni son Studio. Une personne autorisée à restaurer une sauvegarde peut reprendre la restauration avec le même dossier.",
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
      "Ouvrez le lien dans votre navigateur pour vérifier lesquelles de vos permissions l'agent peut utiliser sur ce site.",
    start: "Le déployer vous-même",
    startSummary: "Depuis un terminal, dans le dossier du site",
    reviewStep: "Examiner un aperçu",
    reviewStepWhy:
      "Chaque aperçu a son lien, ses données, son Studio et sa boîte de test. Essayez-y le site avant les visiteurs.",
    publishStep: "Publier le build que vous avez examiné",
    publishStepWhy:
      "Les visiteurs reçoivent exactement les fichiers de cet aperçu. L'enregistrement des secrets manquants nécessite une permission distincte.",
    startLogin: "Autorisez cet ordinateur à travailler sur tous vos sites. Une seule fois suffit.",
    startLink: (site, origin) =>
      `Associez ce dossier à ${site} sur ${origin}. Vérifiez ces deux valeurs dans pakshi.json et enregistrez ce fichier dans Git.`,
    startDeploy: "Déployez le site.",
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
    what: "Ce qui a changé",
    live: "En ligne",
    back: "Revenir…",
    backUnknown: "Pakshi n'a pas pu vérifier quelles versions peuvent revenir",
    backUnknownWhy:
      "Cette page réessaie toutes les 30 secondes, puis montre les versions auxquelles vous pouvez revenir.",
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
    noReleasesWhy: "Chaque version apparaît ici avec ce qui a changé.",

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
    takeSource: (live) => {
      if (!live) return "Il n'y a pas de version en ligne à télécharger.";
      return live.commit
        ? `Pakshi a enregistré la version ${live.release} au commit ${live.commit}. Un propriétaire doit autoriser le téléchargement du code source.`
        : `Pakshi n'a pas le code source de la version ${live.release}. Demandez les fichiers d'origine avant d'accepter.`;
    },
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
