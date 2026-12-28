import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    overview: "Overview",
    releases: "Releases",
    failures: "Failures",
    settings: "Settings",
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
    team: "Team",
    place: "Data near",
    version: "Version of Pakshi",
    nobody: "Nobody who is here now",

    onlineSince: (release: number, moment: string) =>
      `Release ${release} has been online since ${moment}`,
    isOld: "This page couldn't be refreshed. We try again by ourselves",
    spreading: "For up to a minute, some visitors still get what was there before",
    offline: {
      now: (by: string | null) =>
        by ? `${by} has taken this site offline` : "This site was taken offline",
      why: "Visitors find no site. Its data and its Studio are as they were.",
      end: "Put it online again",
      endAsk: (site: string) => `Put ${site} online again?`,
      endWhy: "Visitors get the release that they had before.",
    },
    paused: {
      now: (by: string | null) =>
        by ? `${by} has paused deployments` : "Deployments of this site are paused",
      why: "Nobody can preview or deploy it. Nothing of it is online yet.",
      end: "Allow deployments",
      endAsk: (site: string) => `Allow deployments of ${site} again?`,
      endWhy: "The team can preview and deploy it again. Nothing goes online by itself.",
    },
    deletedNow: (by: string | null) => (by ? `${by} deleted this site` : "This site is deleted"),
    deletedWhy: (day: string) => `Visitors find no site, and its data goes ${day}.`,
    bringBack: "Bring it back",
    bringBackAsk: (site: string) => `Bring ${site} back?`,
    bringBackWhy: "Everything is as it was, and visitors get the site again.",
    working: "A change is on its way",
    goingOnline: "It's going online",
    gettingReady: "Getting ready for the data of a backup",
    refused: "The last deployment was refused",
    refusedStill: "Visitors still get the release before.",
    trouble: "The platform couldn't do this",
    troubleFor: "An administrator can mend it.",
    keepLive: "Keep what visitors get",
    keepLiveAsk: (site: string) => `Keep ${site} as visitors get it?`,
    keepLiveWhy: "Its record says then what is online now. Nothing changes for visitors.",
    makeAgain: "Make it as recorded",
    makeAgainAsk: (site: string) => `Make ${site} as its record says?`,
    makeAgainWhy:
      "This makes again what is missing. If visitors have a newer release than the record knows, they get the earlier one.",
    needsOwner: "Nobody is an owner in its Studio",
    needsOwnerWhy:
      "The site goes on, and nobody can change its content. This stays here until somebody has opened the link.",
    stopped: (domain: string) => `${domain} doesn't show this site any more`,
    stoppedWhy: (host: string) =>
      `Its emails and payments now lead to ${host}, where the site works. The settings say what the domain needs.`,
    toDomains: "Look at the domain",
    offered: (team: string) => `${team} can take this site over`,
    offeredWhy: "Nothing changes until one of its leads takes it.",
    keepIt: "Keep it",
    restoring: "This site waits for the rest of a backup",
    restoringWhy:
      "Until all of the data is here, nobody can open the site or its Studio. If the restore stopped, run it again with the same folder, and it goes on from there.",
    copyCommand: "Copy the command",
    rewindWaits: "The records haven't gone back yet",
    rewindWaitsWhy: (moment: string) => `They go back to ${moment} once the site is online again.`,
    rewindFailed: "The records are as they were before",
    rewindFailedWhy: (moment: string) => `They should have gone back to ${moment}.`,
    rewound: "The records were taken back",
    rewoundWhy: (done: string, to: string) => `Since ${done}, they are as they were ${to}.`,
    undoRewind: "Undo that",
    undoRewindAsk: "Go back to the records from before?",
    undoRewindWhy: "What was saved since then goes away.",
    cantPay: "Nobody can pay yet",
    cantPayWhy: (keys: string, companies: string) =>
      `The site is online without ${keys}. Once these secrets are set, people can pay with ${companies}. Nobody has to deploy again.`,
    setThem: "Set them",

    agent: "Let an agent build it",
    agentWhy:
      "The agent runs this in the folder of the website. Give it a workspace with a home directory of its own, without another login or a deploy key.",
    agentAccess:
      "The command prints a link for your browser. There you choose whether the agent may only build and preview this site, or also deploy it to production. Each build that it previews comes to this page, with a link of its own.",
    ownerLater: "After the first release, a lead can make the link for the owner of Studio here.",
    start: "Put it online yourself",
    startWhy: "In a terminal, in the folder of the website:",
    startLogin: "Let this computer work on all your sites. You need this once.",
    startDeploy: (site: string) =>
      `Deploy. When it asks where the site should run, choose Pakshi Cloud and ${site}.`,
    startOwner: "The first deployment ends with a link with which you become the owner of Studio.",
    elsewhere: "Go on with it on another computer",
    elsewhereWhy: "This gets the source of the live release, without secrets.",

    happened: "What happened",
    earlier: "Earlier",
    newest: "The newest",
    withKey: (by: string, key: string) => `${by}, with the deploy key ${key}`,

    release: (number: number) => `Release ${number}`,
    when: "When",
    who: "Who",
    what: "What changed",
    live: "Online now",
    back: "Go back to this",
    backAsk: (number: number) => `Go back to release ${number}?`,
    backWhy: "Visitors get it again within a minute. The data stays as it is.",
    backDone: (number: number) => `Release ${number} is on its way`,
    wentBack: (number: number) => `The same as release ${number}`,
    first: "The first one",
    noStory: {
      no_source: "The source of this one or of the one before wasn't saved, so nobody can say.",
      too_many: "The site has more than 1,000 files, so nobody has compared them.",
    },
    noStoryYet: "Nobody has compared them yet. Look again in a minute.",
    nothing: "The same source, built again",
    files: (count: number, names: string) =>
      `${count === 1 ? "1 file" : `${count} files`}: ${names}`,
    more: (count: number) => `and ${count} more`,
    changes: { added: "new", changed: "", deleted: "deleted" },
    noReleases: "No release yet",
    noReleasesWhy: "Each deployment that visitors get stands here, with what changed.",

    takeTitle: (site: string, team: string) => `Take ${site} over to ${team}`,
    takeWhy: (by: string) => `${by} wants to give this site to your team.`,
    takeOnline: (host: string) =>
      `It stays online at ${host}, with its data, its domains and its Studio.`,
    takeOffline: "It isn't online now.",
    takeRest:
      "Its secrets stay. Its deploy keys and its previews end, and the team that has it now can't open it any more.",
    take: "Take it over",
    noOffer: "Nobody offers you this site",
    noOfferWhy:
      "Only a lead of the team that gets it can take it over. It is also gone if somebody took the offer back.",
  },
  fr: {
    overview: "Aperçu",
    releases: "Versions",
    failures: "Échecs",
    settings: "Réglages",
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
    team: "Équipe",
    place: "Données près de",
    version: "Version de Pakshi",
    nobody: "Quelqu'un qui n'est plus ici",

    onlineSince: (release, moment) => `La version ${release} est en ligne depuis ${moment}`,
    isOld: "Cette page n'a pas pu être actualisée. Un nouvel essai a lieu tout seul",
    spreading: "Pendant une minute au plus, certains visiteurs ont encore ce qui était là avant",
    offline: {
      now: (by) => (by ? `${by} a mis ce site hors ligne` : "Ce site a été mis hors ligne"),
      why: "Les visiteurs ne trouvent aucun site. Ses données et son Studio n'ont pas changé.",
      end: "Remettre en ligne",
      endAsk: (site) => `Remettre ${site} en ligne ?`,
      endWhy: "Les visiteurs retrouvent la version qu'ils avaient avant.",
    },
    paused: {
      now: (by) =>
        by
          ? `${by} a mis les déploiements en pause`
          : "Les déploiements de ce site sont en pause",
      why: "Personne ne peut le prévisualiser ni le déployer. Rien n'est encore en ligne.",
      end: "Autoriser les déploiements",
      endAsk: (site) => `Autoriser de nouveau les déploiements de ${site} ?`,
      endWhy:
        "L'équipe peut de nouveau le prévisualiser et le déployer. Rien n'est mis en ligne tout seul.",
    },
    deletedNow: (by) => (by ? `${by} a supprimé ce site` : "Ce site est supprimé"),
    deletedWhy: (day) => `Les visiteurs ne trouvent aucun site, et ses données partent ${day}.`,
    bringBack: "Le faire revenir",
    bringBackAsk: (site) => `Faire revenir ${site} ?`,
    bringBackWhy: "Tout est comme avant, et les visiteurs retrouvent le site.",
    working: "Un changement est en route",
    goingOnline: "Le site arrive en ligne",
    gettingReady: "Préparation pour les données d'une sauvegarde",
    refused: "Le dernier déploiement a été refusé",
    refusedStill: "Les visiteurs ont toujours la version d'avant.",
    trouble: "La plateforme n'a pas pu faire ceci",
    troubleFor: "Un administrateur peut le réparer.",
    keepLive: "Garder ce que les visiteurs ont",
    keepLiveAsk: (site) => `Garder ${site} comme les visiteurs l'ont ?`,
    keepLiveWhy: "Sa fiche dira ce qui est en ligne maintenant. Rien ne change pour les visiteurs.",
    makeAgain: "Suivre la fiche",
    makeAgainAsk: (site) => `Mettre ${site} comme sa fiche le dit ?`,
    makeAgainWhy:
      "Ceci refait ce qui manque. Si les visiteurs ont une version plus récente que celle de la fiche, ils reçoivent l'ancienne.",
    needsOwner: "Personne n'est propriétaire dans son Studio",
    needsOwnerWhy:
      "Le site continue, et personne ne peut changer son contenu. Ceci reste ici tant que personne n'a ouvert le lien.",
    stopped: (domain) => `${domain} ne montre plus ce site`,
    stoppedWhy: (host) =>
      `Ses e-mails et ses paiements mènent maintenant à ${host}, où le site fonctionne. Les réglages disent ce qu'il faut au domaine.`,
    toDomains: "Voir le domaine",
    offered: (team) => `${team} peut reprendre ce site`,
    offeredWhy: "Rien ne change tant qu'un de ses responsables ne l'a pas repris.",
    keepIt: "Le garder",
    restoring: "Ce site attend le reste d'une sauvegarde",
    restoringWhy:
      "Tant que toutes les données ne sont pas là, personne ne peut ouvrir le site ni son Studio. Si la restauration s'est arrêtée, relancez-la avec le même dossier, et elle continue.",
    copyCommand: "Copier la commande",
    rewindWaits: "Les données ne sont pas encore revenues en arrière",
    rewindWaitsWhy: (moment) =>
      `Elles reviennent à ${moment} quand le site est de nouveau en ligne.`,
    rewindFailed: "Les données sont comme avant",
    rewindFailedWhy: (moment) => `Elles auraient dû revenir à ${moment}.`,
    rewound: "Les données sont revenues en arrière",
    rewoundWhy: (done, to) => `Depuis ${done}, elles sont comme elles étaient ${to}.`,
    undoRewind: "Annuler ceci",
    undoRewindAsk: "Revenir aux données d'avant ?",
    undoRewindWhy: "Ce qui a été enregistré depuis disparaît.",
    cantPay: "Personne ne peut encore payer",
    cantPayWhy: (keys, companies) =>
      `Le site est en ligne sans ${keys}. Quand ces secrets sont enregistrés, on peut payer avec ${companies}. Pas besoin de déployer à nouveau.`,
    setThem: "Les enregistrer",

    agent: "Le faire construire par un agent",
    agentWhy:
      "L'agent lance ceci dans le dossier du site. Donnez-lui un espace de travail avec son propre dossier personnel, sans autre connexion ni clé de déploiement.",
    agentAccess:
      "La commande affiche un lien pour votre navigateur. Vous y choisissez si l'agent peut seulement construire et prévisualiser ce site, ou aussi le mettre en production. Chaque build qu'il prévisualise arrive sur cette page, avec son propre lien.",
    ownerLater:
      "Après la première version, un responsable peut créer ici le lien pour le propriétaire de Studio.",
    start: "Le mettre en ligne vous-même",
    startWhy: "Dans un terminal, dans le dossier du site :",
    startLogin: "Autorisez cet ordinateur à travailler sur tous vos sites. Une seule fois suffit.",
    startDeploy: (site) =>
      `Déployez. Quand la commande demande où mettre le site, choisissez Pakshi Cloud et ${site}.`,
    startOwner:
      "Le premier déploiement se termine par un lien avec lequel vous devenez propriétaire de Studio.",
    elsewhere: "Continuer sur un autre ordinateur",
    elsewhereWhy: "Ceci donne le code source de la version en ligne, sans les secrets.",

    happened: "Ce qui s'est passé",
    earlier: "Plus tôt",
    newest: "Le plus récent",
    withKey: (by, key) => `${by}, avec la clé de déploiement ${key}`,

    release: (number) => `Version ${number}`,
    when: "Quand",
    who: "Qui",
    what: "Ce qui a changé",
    live: "En ligne",
    back: "Revenir à celle-ci",
    backAsk: (number) => `Revenir à la version ${number} ?`,
    backWhy:
      "Les visiteurs la retrouvent en moins d'une minute. Les données restent comme elles sont.",
    backDone: (number) => `La version ${number} est en route`,
    wentBack: (number) => `La même que la version ${number}`,
    first: "La première",
    noStory: {
      no_source:
        "Le code source de celle-ci ou de la précédente n'a pas été enregistré, donc personne ne peut le dire.",
      too_many: "Le site a plus de 1 000 fichiers, donc personne ne les a comparés.",
    },
    noStoryYet: "Personne ne les a encore comparées. Regardez de nouveau dans une minute.",
    nothing: "Le même code source, construit à nouveau",
    files: (count, names) => `${count === 1 ? "1 fichier" : `${count} fichiers`} : ${names}`,
    more: (count) => `et ${count} de plus`,
    changes: { added: "nouveau", changed: "", deleted: "supprimé" },
    noReleases: "Aucune version pour l'instant",
    noReleasesWhy: "Chaque déploiement que les visiteurs reçoivent est ici, avec ce qui a changé.",

    takeTitle: (site, team) => `Reprendre ${site} pour ${team}`,
    takeWhy: (by) => `${by} veut donner ce site à votre équipe.`,
    takeOnline: (host) =>
      `Il reste en ligne à ${host}, avec ses données, ses domaines et son Studio.`,
    takeOffline: "Il n'est pas en ligne maintenant.",
    takeRest:
      "Ses secrets restent. Ses clés de déploiement et ses aperçus prennent fin, et l'équipe qui l'a maintenant ne peut plus l'ouvrir.",
    take: "Le reprendre",
    noOffer: "Personne ne vous propose ce site",
    noOfferWhy:
      "Seul un responsable de l'équipe qui le reçoit peut le reprendre. La proposition disparaît aussi si quelqu'un l'a retirée.",
  },
});
