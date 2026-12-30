import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "Installation",
    versions: "Pakshi versions",
    versionsWhy:
      "Try a new version on one site first. When you roll it out, Pakshi updates up to four sites at a time and stops if several updates fail.",
    noVersions: "Pakshi installs the first version automatically. This can take a few minutes.",
    published: (when: string) => `Published ${when}`,
    forAll: "Current version",
    stopped: "Stopped",
    goesOut: "Rolling out",
    withIt: (count: number) => (count === 1 ? "used by 1 site" : `used by ${count} sites`),
    waiting: (count: number) => (count === 1 ? "1 site to update" : `${count} sites to update`),
    skipped: (count: number) =>
      count === 1 ? "1 site can't be updated yet" : `${count} sites can't be updated yet`,
    refusedBy: (sites: string) => `The update failed for ${sites}.`,
    tryIt: "Try on one site…",
    tryTitle: (version: string) => `Try ${version} on one site`,
    tryWhy: "If the update fails, the site keeps its current version.",
    trySite: "Site",
    tryDone: "The update has started. Check the site in a minute.",
    give: "Roll out to all sites",
    giveAsk: (version: string) => `Roll out ${version} to all sites?`,
    giveWhy:
      "Pakshi updates up to four sites at a time, and new deployments use this version too. If several updates fail, the rollout stops and the remaining sites keep their current version.",
    goBack: "Roll back to this version",
    goBackAsk: (version: string) => `Roll all sites back to ${version}?`,

    allWell: "No action needed",
    needYou: (count: number) =>
      count === 1 ? "1 item needs attention" : `${count} items need attention`,
    stepsLeft: (count: number) => (count === 1 ? "1 step left" : `${count} steps left`),
    attention: "Needs attention",
    waits: "Waiting for you",
    stuck: "Stuck",
    versionStopped: (version: string) => `The rollout of ${version} has stopped`,
    versionStoppedWhy:
      "Several updates failed. Those sites keep their previous version, and Pakshi updates no more sites until you continue.",
    giveAgain: "Continue rollout",

    first: "Next steps",
    firstWhy: "Complete these steps to set up the installation.",
    done: "Done",
    nextStep: "To do",
    onItsWay: "In progress",
    firstVersion: "First Pakshi version",
    firstVersionDone: "Installed. New sites use it.",
    firstPeople: "Second administrator",
    firstPeopleWhy:
      "If you lose access to your email, another administrator can still manage everything. Without one, you need the Cloudflare account and the command npx @pakshi/cli host admin.",
    toPeople: "Open People",
    firstSite: "First site",
    firstSiteWhy: "After creating a site, grant your developer access under Site permissions.",
    toNewSite: "New site",

    sending: "Email limits per site",
    sendingWhy:
      "Emails above these limits wait until the site can send more. Sign-in codes don't count.",
    letters: "Letters",
    changeSending: "Change limit",
    notices: "Receipts and other notices",
    noticesADay: "Receipts and other notices a day",
    noticesHint: "The limit for letters is twice as high. A change can take a minute to apply.",
    sendingSaved: "Saved",
    ownSending: "Sites with their own limit",
    ownSendingOf: (site: string) => `Email limit for ${site}`,
    limitOne: "Set a limit for one site…",
    inADay: (notices: string) => `${notices} a day`,

    records: "Compare with Cloudflare",
    recordsWhy:
      "Checks whether this console's records match what runs on Cloudflare. Comparing changes nothing. Pakshi also checks every night.",
    compare: "Compare now",
    agree: "Everything matches",
    unknown: "This console has no record of this site",
    unknownWhy: (things: string) => `Found on Cloudflare: ${things}`,
    adopt: "Assign to an organization…",
    adoptTitle: (site: string) => `Which organization gets ${site}?`,
    adoptDone: "The organization can now manage it",
    organization: "Organization",
    missing: "Missing on Cloudflare",
    runtimeMismatch: "The Runtime doesn't match the live release.",
    deploymentPending:
      "The Runtime and the site don't match yet. Compare again when the deployment has finished.",
    behind: "The record doesn't match",
    behindLive: (release: number) => `Visitors get release ${release} of the platform`,
    behindNone: "Visitors can't see a site",
    preview: "This preview isn't in the records",
    previewWhy: "It ends automatically within a few minutes.",
    repairAll: "Update all records",
    repairAllAsk: "Update all records to match Cloudflare?",
    repairAllWhy: "Each record then shows what Cloudflare has now. Nothing changes for visitors.",
    repaired: (count: number) => (count === 1 ? "1 record updated" : `${count} records updated`),

    restores: "This console was restored from a backup",
    restoredFrom: (from: string, until: string) =>
      `Its records are from ${from}. Changes made here after that, up to ${until}, are missing.`,
    restoredWithout: (until: string) => `Changes made here up to ${until} are missing.`,
    tellAll: "Notify owners and administrators",
    tellAllAsk: "Email all owners and administrators?",
    tellAllWhy:
      "The email says how old the records are, and asks them to check their people and deploy keys.",
    told: (count: number) =>
      count === 1 ? "1 person gets an email" : `${count} people get an email`,
    toldAt: (when: string) => `The owners were told ${when}`,

    about: "About",
    addresses: "Site addresses",
    emails: "This console sends email from",
    whoSignsIn: "Who can sign in",
    domains: (domains: readonly string[]) =>
      `Anyone with an address at ${new Intl.ListFormat("en", { type: "disjunction" }).format(domains)}, and people who are invited`,
    signIn: "Sign-in methods",
    withEmail: "Email code",
    withGoogle: "Email code or Google",
    onlyGoogle: "Google",

    activity: "Activity",
    activityWhy: "Who did what, newest first.",
    activitySearch: "Search by person, organization or site",
    area: "Kind",
    site: "Site",
    everything: "All",
    what: "What",
    who: "Who",
    when: "When",
    withKey: (by: string, key: string) => `${by}, with deploy key ${key}`,
    noActivity: "No activity yet",
    areas: {
      releases: "Releases and previews",
      sites: "Sites and domains",
      people: "People and organizations",
      access: "Secrets, keys and links",
      data: "Data",
      installation: "Installation",
    },
  },
  fr: {
    title: "Installation",
    versions: "Versions de Pakshi",
    versionsWhy:
      "Essayez d'abord une nouvelle version sur un site. Quand vous la déployez partout, Pakshi met à jour quatre sites au plus à la fois et s'arrête si plusieurs mises à jour échouent.",
    noVersions:
      "Pakshi installe la première version automatiquement. Cela peut prendre quelques minutes.",
    published: (when) => `Publiée ${when}`,
    forAll: "Version actuelle",
    stopped: "Arrêtée",
    goesOut: "Mise à jour en cours",
    withIt: (count) => (count === 1 ? "utilisée par 1 site" : `utilisée par ${count} sites`),
    waiting: (count) => (count === 1 ? "1 site à mettre à jour" : `${count} sites à mettre à jour`),
    skipped: (count) =>
      count === 1
        ? "1 site ne peut pas encore être mis à jour"
        : `${count} sites ne peuvent pas encore être mis à jour`,
    refusedBy: (sites) => `La mise à jour a échoué pour ${sites}.`,
    tryIt: "Essayer sur un site…",
    tryTitle: (version) => `Essayer ${version} sur un site`,
    tryWhy: "Si la mise à jour échoue, le site garde sa version actuelle.",
    trySite: "Site",
    tryDone: "La mise à jour a commencé. Regardez le site dans une minute.",
    give: "Déployer sur tous les sites",
    giveAsk: (version) => `Déployer ${version} sur tous les sites ?`,
    giveWhy:
      "Pakshi met à jour quatre sites au plus à la fois, et les nouveaux déploiements utilisent aussi cette version. Si plusieurs mises à jour échouent, tout s'arrête et les autres sites gardent leur version actuelle.",
    goBack: "Revenir à cette version",
    goBackAsk: (version) => `Ramener tous les sites à ${version} ?`,

    allWell: "Rien à faire",
    needYou: (count) =>
      count === 1
        ? "1 élément demande votre attention"
        : `${count} éléments demandent votre attention`,
    stepsLeft: (count) => (count === 1 ? "Encore 1 étape" : `Encore ${count} étapes`),
    attention: "À voir",
    waits: "Vous attend",
    stuck: "Bloqué",
    versionStopped: (version) => `La mise à jour vers ${version} s'est arrêtée`,
    versionStoppedWhy:
      "Plusieurs mises à jour ont échoué. Ces sites gardent leur version précédente, et Pakshi ne met plus aucun site à jour avant que vous ne continuiez.",
    giveAgain: "Continuer la mise à jour",

    first: "Prochaines étapes",
    firstWhy: "Suivez ces étapes pour préparer l'installation.",
    done: "Fait",
    nextStep: "À faire",
    onItsWay: "En cours",
    firstVersion: "Première version de Pakshi",
    firstVersionDone: "Installée. Les nouveaux sites l'utilisent.",
    firstPeople: "Deuxième administrateur",
    firstPeopleWhy:
      "Si vous perdez l'accès à votre boîte e-mail, un autre administrateur peut encore tout gérer. Sans lui, il vous faut le compte Cloudflare et la commande npx @pakshi/cli host admin.",
    toPeople: "Ouvrir Personnes",
    firstSite: "Premier site",
    firstSiteWhy:
      "Après avoir créé un site, donnez accès à votre développeur sous Permissions par site.",
    toNewSite: "Nouveau site",

    sending: "Limites des e-mails par site",
    sendingWhy:
      "Les e-mails au-delà de ces limites attendent que le site puisse en envoyer d'autres. Les codes de connexion ne comptent pas.",
    letters: "Lettres",
    changeSending: "Changer la limite",
    notices: "Reçus et autres avis",
    noticesADay: "Reçus et autres avis par jour",
    noticesHint:
      "La limite des lettres est deux fois plus haute. Un changement peut prendre une minute.",
    sendingSaved: "Enregistré",
    ownSending: "Sites avec leur propre limite",
    ownSendingOf: (site) => `Limite des e-mails pour ${site}`,
    limitOne: "Fixer une limite pour un site…",
    inADay: (notices) => `${notices} par jour`,

    records: "Comparer avec Cloudflare",
    recordsWhy:
      "Vérifie si les fiches de cette console correspondent à ce qui tourne sur Cloudflare. Comparer ne change rien. Pakshi vérifie aussi chaque nuit.",
    compare: "Comparer maintenant",
    agree: "Tout concorde",
    unknown: "Cette console n'a pas de fiche pour ce site",
    unknownWhy: (things) => `Trouvé sur Cloudflare : ${things}`,
    adopt: "Attribuer à une organisation…",
    adoptTitle: (site) => `Quelle organisation reçoit ${site} ?`,
    adoptDone: "L'organisation peut maintenant le gérer",
    organization: "Organisation",
    missing: "Manque sur Cloudflare",
    runtimeMismatch: "Le Runtime ne correspond pas à la version en ligne.",
    deploymentPending:
      "Le Runtime et le site diffèrent. Relancez la comparaison après le déploiement.",
    behind: "La fiche ne correspond pas",
    behindLive: (release) => `Les visiteurs ont la version ${release} de la plateforme`,
    behindNone: "Les visiteurs ne trouvent aucun site",
    preview: "Cet aperçu n'est pas dans les fiches",
    previewWhy: "Il prend fin automatiquement en quelques minutes.",
    repairAll: "Mettre à jour toutes les fiches",
    repairAllAsk: "Mettre à jour toutes les fiches selon Cloudflare ?",
    repairAllWhy:
      "Chaque fiche dira alors ce que Cloudflare a maintenant. Rien ne change pour les visiteurs.",
    repaired: (count) => (count === 1 ? "1 fiche mise à jour" : `${count} fiches mises à jour`),

    restores: "Cette console a été restaurée depuis une sauvegarde",
    restoredFrom: (from, until) =>
      `Ses données datent de ${from}. Les changements faits ici ensuite, jusqu'à ${until}, manquent.`,
    restoredWithout: (until) => `Les changements faits ici jusqu'à ${until} manquent.`,
    tellAll: "Prévenir les propriétaires et les administrateurs",
    tellAllAsk: "Envoyer un e-mail à tous les propriétaires et administrateurs ?",
    tellAllWhy:
      "L'e-mail dit de quand datent les données, et demande de vérifier les personnes et les clés de déploiement.",
    told: (count) =>
      count === 1 ? "1 personne reçoit un e-mail" : `${count} personnes reçoivent un e-mail`,
    toldAt: (when) => `Les propriétaires ont été prévenus ${when}`,

    about: "À propos",
    addresses: "Adresses des sites",
    emails: "Cette console envoie ses e-mails depuis",
    whoSignsIn: "Qui peut se connecter",
    domains: (domains) =>
      `Toute personne avec une adresse chez ${new Intl.ListFormat("fr", { type: "disjunction" }).format(domains)}, et les personnes invitées`,
    signIn: "Méthodes de connexion",
    withEmail: "Code par e-mail",
    withGoogle: "Code par e-mail ou Google",
    onlyGoogle: "Google",

    activity: "Activité",
    activityWhy: "Qui a fait quoi, le plus récent d'abord.",
    activitySearch: "Chercher par personne, organisation ou site",
    area: "Genre",
    site: "Site",
    everything: "Tout",
    what: "Quoi",
    who: "Qui",
    when: "Quand",
    withKey: (by, key) => `${by}, avec la clé de déploiement ${key}`,
    noActivity: "Aucune activité pour l'instant",
    areas: {
      releases: "Versions et aperçus",
      sites: "Sites et domaines",
      people: "Personnes et organisations",
      access: "Secrets, clés et liens",
      data: "Données",
      installation: "Installation",
    },
  },
});
