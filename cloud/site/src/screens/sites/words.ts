import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "Sites",
    waiting: "Needs attention",
    waitingEmpty: "No site needs attention",
    waitingEmptyWhy:
      "None was refused, is in trouble, waits for a backup, or lacks an owner, a payment key or its domain.",
    all: "All",
    search: "Search by name",
    name: "Name",
    state: "Production",
    address: "Address",
    organization: "Organization",
    lastChange: "Last activity",
    states: {
      online: "Online",
      new: "Not online yet",
      paused: "Deployments paused",
      offline: "Taken offline",
      deleted: "Deleted",
    },
    attempt: "To do",
    attempts: {
      working: "Change on its way",
      refused: "Latest change refused",
      trouble: "Change is stuck",
    },
    noOwner: "Studio needs an owner",
    cantPay: "Nobody can pay",
    stopped: (domain: string) => `${domain} has stopped`,
    restoring: "Waits for a backup",
    none: "No site here yet",
    noneOwner:
      "To open an existing site, choose permission to see the site and its status under Site permissions in its organization.",
    noneMember: "Ask an organization owner for permission to see the site and its status.",
    offer: (site: string, organization: string) =>
      `${site} is offered to your organization ${organization}`,
    offerWhy: (by: string, from: string) =>
      `${by} offers it. You own that organization, so you can accept or decline. Until then it stays in ${from}.`,
    look: "Accept or decline…",
    setUp: "Installation setup",
    setUpWhy: "The page Installation lists what is left to do.",
    setUpLook: "See the next steps",
    new: "New site",
    newWhy: "Its name is in its address. Neither the name nor the place can change later.",
    make: "Make the site",
    made: "The site is made",
    nameHint: (domain: string) =>
      `Lowercase letters, numbers and single hyphens, such as harbour-roasters. Its first address is <name>.${domain}.`,
    nameIs: (host: string) =>
      `Its first address is ${host}. You can add a domain of its own later.`,
    place: "Where are most of its visitors?",
    placeHint: "The site keeps its data near them, so that its pages open quickly.",
  },
  fr: {
    title: "Sites",
    waiting: "À voir",
    waitingEmpty: "Aucun site n'a besoin de vous",
    waitingEmptyWhy:
      "Aucun n'a été refusé, n'est en difficulté ou n'attend une sauvegarde, et il ne manque ni propriétaire, ni clé de paiement, ni domaine.",
    all: "Tous",
    search: "Chercher par nom",
    name: "Nom",
    state: "Production",
    address: "Adresse",
    organization: "Organisation",
    lastChange: "Dernière activité",
    states: {
      online: "En ligne",
      new: "Pas encore en ligne",
      paused: "Déploiements en pause",
      offline: "Mis hors ligne",
      deleted: "Supprimé",
    },
    attempt: "À faire",
    attempts: {
      working: "Changement en route",
      refused: "Dernier changement refusé",
      trouble: "Changement bloqué",
    },
    noOwner: "Studio a besoin d'un propriétaire",
    cantPay: "Personne ne peut payer",
    stopped: (domain) => `${domain} ne répond plus`,
    restoring: "Attend une sauvegarde",
    none: "Aucun site ici pour l'instant",
    noneOwner:
      "Pour ouvrir un site existant, choisissez la permission de voir le site et son état sous Permissions par site dans son organisation.",
    noneMember:
      "Demandez à un propriétaire de votre organisation la permission de voir le site et son état.",
    offer: (site, organization) => `${site} est proposé à votre organisation ${organization}`,
    offerWhy: (by, from) =>
      `${by} le propose. Vous êtes propriétaire de cette organisation, donc vous pouvez accepter ou refuser. D'ici là, il reste dans ${from}.`,
    look: "Accepter ou refuser…",
    setUp: "Configuration de l'installation",
    setUpWhy: "La page Installation dit ce qu'il reste à faire.",
    setUpLook: "Voir les étapes suivantes",
    new: "Nouveau site",
    newWhy: "Son nom est dans son adresse. Ni le nom ni le lieu ne peuvent changer ensuite.",
    make: "Créer le site",
    made: "Le site est créé",
    nameHint: (domain) =>
      `Lettres minuscules, chiffres et tirets simples, par exemple harbour-roasters. Sa première adresse est <nom>.${domain}.`,
    nameIs: (host) =>
      `Sa première adresse est ${host}. Vous pourrez ajouter son propre domaine plus tard.`,
    place: "Où sont la plupart de ses visiteurs ?",
    placeHint: "Le site garde ses données près d'eux, pour que ses pages s'ouvrent vite.",
  },
});

/** Where the data of a site can be. `places` in `@repo/definition/hosting` has them in English. */
export const places = inLanguages({
  en: {
    africa: "Africa",
    asia: "India, and the rest of Asia",
    "eastern-europe": "Eastern Europe",
    "japan-and-korea": "Japan and Korea",
    "middle-east": "The Middle East",
    "north-america-east": "The east of the United States and Canada",
    "north-america-west": "The west of the United States and Canada",
    oceania: "Australia, New Zealand and the Pacific",
    "south-america": "South America",
    "western-europe": "The United Kingdom, and the rest of Western Europe",
  },
  fr: {
    africa: "Afrique",
    asia: "Inde, et le reste de l'Asie",
    "eastern-europe": "Europe de l'Est",
    "japan-and-korea": "Japon et Corée",
    "middle-east": "Moyen-Orient",
    "north-america-east": "Est des États-Unis et du Canada",
    "north-america-west": "Ouest des États-Unis et du Canada",
    oceania: "Australie, Nouvelle-Zélande et Pacifique",
    "south-america": "Amérique du Sud",
    "western-europe": "Royaume-Uni, et le reste de l'Europe de l'Ouest",
  },
});
