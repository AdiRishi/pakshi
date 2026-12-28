import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "Installation",
    versions: "Versions of Pakshi",
    versionsWhy:
      "Try a new version on a site first. Then four sites at a time get it, and it stops by itself if it fails for too many.",
    noVersions: "No version is published yet",
    published: (when: string) => `Published ${when}`,
    forAll: "For all sites",
    stopped: "Stopped",
    withIt: (count: number) => (count === 1 ? "1 site has it" : `${count} sites have it`),
    waiting: (count: number) => (count === 1 ? "1 waits" : `${count} wait`),
    skipped: (count: number) => (count === 1 ? "1 can't get it yet" : `${count} can't get it yet`),
    refusedBy: (sites: string) => `It didn't work for ${sites}.`,
    tryIt: "Try it on a site…",
    tryTitle: (version: string) => `Try ${version}`,
    tryWhy: "The site keeps the version before if this one doesn't work.",
    trySite: "Site",
    tryDone: "The site gets it now. Look at it in a minute.",
    give: "Give it to all",
    giveAsk: (version: string) => `Give ${version} to all sites?`,
    giveWhy:
      "Four sites at a time get it, and each new deployment brings it. If it fails for too many, the others keep what they have.",
    goBack: "Go back to it",
    goBackAsk: (version: string) => `Take all sites back to ${version}?`,

    troubled: "Sites that need you",
    troubledWhy:
      "The platform failed at these, or their record says something else than Cloudflare.",

    sending: "Emails of the sites",
    sendingWhy: (notices: string, letters: string) =>
      `Each site may send ${notices} receipts and other notices in a day, and ${letters} letters. What is above that waits until there is room. Sign-in codes don't count toward these limits and still go out when you reach them.`,
    changeSending: "Change the number",
    notices: "Receipts and other notices in a day",
    noticesHint: "A site may send twice as many letters. It can take a minute until this counts.",
    sendingSaved: "Saved",
    ownSending: "Sites with another number",
    inADay: (notices: string) => `${notices} in a day`,

    records: "Records and Cloudflare",
    recordsWhy:
      "Compares what is written down here with what Cloudflare has. It changes nothing. A job does the same each night.",
    compare: "Compare now",
    agree: "They agree",
    unknown: "Nobody has this site here",
    unknownWhy: (things: string) => `Cloudflare has: ${things}`,
    adopt: "Give it to a team…",
    adoptTitle: (site: string) => `Which team gets ${site}?`,
    adoptDone: "The team can look after it now",
    team: "Team",
    missing: "Missing in Cloudflare",
    runtimeMismatch: "The Runtime does not match the live release.",
    deploymentPending: "The Runtime and site differ. Compare again when the deployment finishes.",
    behind: "The record says something else",
    behindLive: (release: number) => `Visitors get release ${release} of the platform`,
    behindNone: "Visitors get no site",
    preview: "Another preview than the record knows",
    previewWhy: "It ends by itself within some minutes.",
    repairAll: "Write down what visitors get, for all",
    repairAllAsk: "Write down what visitors get, for all sites?",
    repairAllWhy: "Each record says then what Cloudflare has now. Nothing changes for visitors.",
    repaired: (count: number) =>
      count === 1 ? "1 record is right again" : `${count} records are right again`,

    restores: "This website was brought back from a backup",
    restoredFrom: (from: string, until: string) =>
      `Its records are from ${from}. What somebody changed here until ${until} is missing.`,
    restoredWithout: (until: string) => `What somebody changed here until ${until} is missing.`,
    tellAll: "Tell the leads",
    tellAllAsk: "Send every lead an email?",
    tellAllWhy:
      "It says from when the records are, and asks them to look at their people and deploy keys.",
    told: (count: number) =>
      count === 1 ? "1 person gets an email" : `${count} people get an email`,
    toldAt: (when: string) => `The leads were told ${when}`,

    about: "About",
    sites: "Sites",
    addresses: "Addresses of sites",
    emails: "Emails of this website come from",
    signIn: "Signing in",
    withEmail: "With a code by email",
    withGoogle: "With a code by email, and with Google",
    onlyGoogle: "With Google",

    activity: "Activity",
    activityWhy: "Who did what, the newest first.",
    activitySearch: "Search by person, team or site",
    area: "Kind",
    site: "Site",
    everything: "All",
    what: "What",
    who: "Who",
    when: "When",
    withKey: (by: string, key: string) => `${by}, with the deploy key ${key}`,
    noActivity: "Nobody has done anything yet",
    areas: {
      releases: "Releases and previews",
      sites: "Sites and domains",
      people: "People and teams",
      access: "Secrets, keys and links",
      data: "Data",
      installation: "Installation",
    },
  },
  fr: {
    title: "Installation",
    versions: "Versions de Pakshi",
    versionsWhy:
      "Essayez d'abord une nouvelle version sur un site. Ensuite, quatre sites à la fois la reçoivent, et elle s'arrête d'elle-même si elle échoue trop souvent.",
    noVersions: "Aucune version n'est publiée",
    published: (when) => `Publiée ${when}`,
    forAll: "Pour tous les sites",
    stopped: "Arrêtée",
    withIt: (count) => (count === 1 ? "1 site l'a" : `${count} sites l'ont`),
    waiting: (count) => (count === 1 ? "1 l'attend" : `${count} l'attendent`),
    skipped: (count) =>
      count === 1
        ? "1 ne peut pas encore la recevoir"
        : `${count} ne peuvent pas encore la recevoir`,
    refusedBy: (sites) => `Elle n'a pas marché pour ${sites}.`,
    tryIt: "L'essayer sur un site…",
    tryTitle: (version) => `Essayer ${version}`,
    tryWhy: "Le site garde la version d'avant si celle-ci ne marche pas.",
    trySite: "Site",
    tryDone: "Le site la reçoit maintenant. Regardez-le dans une minute.",
    give: "La donner à tous",
    giveAsk: (version) => `Donner ${version} à tous les sites ?`,
    giveWhy:
      "Quatre sites à la fois la reçoivent, et chaque nouveau déploiement l'apporte. Si elle échoue trop souvent, les autres gardent ce qu'ils ont.",
    goBack: "Y revenir",
    goBackAsk: (version) => `Ramener tous les sites à ${version} ?`,

    troubled: "Des sites ont besoin de vous",
    troubledWhy:
      "La plateforme a échoué pour ceux-ci, ou leur fiche dit autre chose que Cloudflare.",

    sending: "E-mails des sites",
    sendingWhy: (notices, letters) =>
      `Chaque site peut envoyer ${notices} reçus et autres avis par jour, et ${letters} lettres. Le reste attend qu'il y ait de nouveau de la place. Les codes de connexion ne comptent pas dans ces limites et continuent d'être envoyés une fois ces limites atteintes.`,
    changeSending: "Changer le nombre",
    notices: "Reçus et autres avis par jour",
    noticesHint:
      "Un site peut envoyer deux fois plus de lettres. Il faut parfois une minute avant que cela compte.",
    sendingSaved: "Enregistré",
    ownSending: "Sites avec un autre nombre",
    inADay: (notices) => `${notices} par jour`,

    records: "Les fiches et Cloudflare",
    recordsWhy:
      "Compare ce qui est noté ici avec ce que Cloudflare a. Rien ne change. Une tâche fait la même chose chaque nuit.",
    compare: "Comparer maintenant",
    agree: "Tout concorde",
    unknown: "Personne n'a ce site ici",
    unknownWhy: (things) => `Cloudflare a : ${things}`,
    adopt: "Le donner à une équipe…",
    adoptTitle: (site) => `Quelle équipe reçoit ${site} ?`,
    adoptDone: "L'équipe peut maintenant s'en occuper",
    team: "Équipe",
    missing: "Manque dans Cloudflare",
    runtimeMismatch: "Le Runtime ne correspond pas à la version en ligne.",
    deploymentPending:
      "Le Runtime et le site diffèrent. Relancez la comparaison après le déploiement.",
    behind: "La fiche dit autre chose",
    behindLive: (release) => `Les visiteurs ont la version ${release} de la plateforme`,
    behindNone: "Les visiteurs ne trouvent aucun site",
    preview: "Un autre aperçu que celui de la fiche",
    previewWhy: "Il prend fin de lui-même en quelques minutes.",
    repairAll: "Noter ce que les visiteurs ont, pour tous",
    repairAllAsk: "Noter ce que les visiteurs ont, pour tous les sites ?",
    repairAllWhy:
      "Chaque fiche dira alors ce que Cloudflare a maintenant. Rien ne change pour les visiteurs.",
    repaired: (count) =>
      count === 1 ? "1 fiche est de nouveau juste" : `${count} fiches sont de nouveau justes`,

    restores: "Ce site web a été restauré depuis une sauvegarde",
    restoredFrom: (from, until) =>
      `Ses données datent de ${from}. Ce que quelqu'un a changé ici jusqu'à ${until} manque.`,
    restoredWithout: (until) => `Ce que quelqu'un a changé ici jusqu'à ${until} manque.`,
    tellAll: "Prévenir les responsables",
    tellAllAsk: "Envoyer un e-mail à chaque responsable ?",
    tellAllWhy:
      "Il dit de quand datent les données, et demande de regarder les personnes et les clés de déploiement.",
    told: (count) =>
      count === 1 ? "1 personne reçoit un e-mail" : `${count} personnes reçoivent un e-mail`,
    toldAt: (when) => `Les responsables ont été prévenus ${when}`,

    about: "À propos",
    sites: "Sites",
    addresses: "Adresses des sites",
    emails: "Les e-mails de cette application viennent de",
    signIn: "Connexion",
    withEmail: "Avec un code par e-mail",
    withGoogle: "Avec un code par e-mail, et avec Google",
    onlyGoogle: "Avec Google",

    activity: "Activité",
    activityWhy: "Qui a fait quoi, le plus récent d'abord.",
    activitySearch: "Chercher par personne, équipe ou site",
    area: "Genre",
    site: "Site",
    everything: "Tout",
    what: "Quoi",
    who: "Qui",
    when: "Quand",
    withKey: (by, key) => `${by}, avec la clé de déploiement ${key}`,
    noActivity: "Personne n'a encore rien fait",
    areas: {
      releases: "Versions et aperçus",
      sites: "Sites et domaines",
      people: "Personnes et équipes",
      access: "Secrets, clés et liens",
      data: "Données",
      installation: "Installation",
    },
  },
});
