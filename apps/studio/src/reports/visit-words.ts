import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    periods: { today: "Today", week: "Last 7 days", month: "Last 30 days", year: "Last 12 months" },
    latest: (when: string) => `Latest data ${when}.`,
    noLatest: "No data has arrived yet.",
    refreshed: (when: string) => `Refreshed ${when}.`,
    clock: (zone: string) => `Days follow ${zone} time.`,
    isNewest: "This is still the newest report. A new one is prepared every few minutes.",
    visits: "Visits",
    views: "Page views",
    perVisit: "Pages in a visit",
    before: (value: string) => `${value} the time before`,
    help: "A visit starts when someone comes to the site. Reading five pages in one visit counts as five views.",
    pages: "Views by page",
    websites: "Where visits came from",
    direct: "Direct or unknown",
    countries: "Visits by country",
    unknown: "Unknown",
    other: "Other",
    overTime: "Visits over time",
    disabled: "Visits aren't being counted",
    disabledHelp: "Reports start once the person who hosts this site turns counting on.",
    unavailable: "The visits couldn't be read",
    unavailableHelp: "This doesn't mean that nobody came. Refresh to try again.",
    todaySoFar:
      "Today isn't over, so it isn't compared with yesterday. New visits can take a few minutes to appear.",
    missing: "Some data is missing",
    missingDays: (missing: number, all: number) =>
      `${missing} of ${all} days ${missing === 1 ? "has" : "have"} no data. That isn't the same as no visits.`,
    missingMonths: (missing: number, all: number) =>
      `${missing} of ${all} months ${missing === 1 ? "has" : "have"} no data. That isn't the same as no visits.`,
    missingParts: "Part of this period wasn't recorded or hasn't arrived yet.",
    tooLow: "The real totals may be higher, so they aren't compared with the time before.",
    newZone: "The site's time zone changed, and some days were counted on the old clock.",
    notCompared: "Data from the time before is missing, so there is no comparison.",
    none: "No page views in this period",
    noneHelp: "No missing days were found.",
    noneSeen: "No page views recorded",
    noneSeenHelp: "There may have been some on the days without data.",
    noneToday: "No page views recorded yet today",
  },
  fr: {
    periods: {
      today: "Aujourd'hui",
      week: "7 derniers jours",
      month: "30 derniers jours",
      year: "12 derniers mois",
    },
    latest: (when) => `Dernières données reçues ${when}.`,
    noLatest: "Aucune donnée n'est encore arrivée.",
    refreshed: (when) => `Actualisé ${when}.`,
    clock: (zone) => `Les jours suivent l'heure du fuseau ${zone}.`,
    isNewest:
      "C'est toujours le rapport le plus récent. Un nouveau est préparé toutes les quelques minutes.",
    visits: "Visites",
    views: "Pages vues",
    perVisit: "Pages par visite",
    before: (value) => `${value} la période d'avant`,
    help: "Une visite commence quand une personne arrive sur le site. Si elle lit cinq pages en une visite, on compte cinq pages vues.",
    pages: "Vues par page",
    websites: "Origine des visites",
    direct: "Directe ou inconnue",
    countries: "Visites par pays",
    unknown: "Inconnu",
    other: "Autres",
    overTime: "Évolution des visites",
    disabled: "Les visites ne sont pas comptées",
    disabledHelp:
      "Les rapports commenceront quand la personne qui héberge ce site activera le comptage.",
    unavailable: "Impossible de lire les visites",
    unavailableHelp: "Cela ne veut pas dire que personne n'est venu. Actualisez pour réessayer.",
    todaySoFar:
      "La journée n'est pas finie, elle n'est donc pas comparée à hier. Les nouvelles visites peuvent mettre quelques minutes à apparaître.",
    missing: "Il manque des données",
    missingDays: (missing, all) =>
      `${missing} ${missing < 2 ? "jour" : "jours"} sur ${all} sans données. Cela ne veut pas dire sans visites.`,
    missingMonths: (missing, all) =>
      `${missing} mois sur ${all} sans données. Cela ne veut pas dire sans visites.`,
    missingParts:
      "Une partie de cette période n'a pas été enregistrée ou n'est pas encore arrivée.",
    tooLow:
      "Les vrais totaux peuvent être plus élevés, ils ne sont donc pas comparés à la période d'avant.",
    newZone:
      "Le fuseau horaire du site a changé, et certains jours ont été comptés à l'ancienne heure.",
    notCompared: "Il manque des données de la période d'avant, il n'y a donc pas de comparaison.",
    none: "Aucune page vue pendant cette période",
    noneHelp: "Aucun jour manquant n'a été trouvé.",
    noneSeen: "Aucune page vue enregistrée",
    noneSeenHelp: "Il y en a peut-être eu les jours sans données.",
    noneToday: "Aucune page vue enregistrée pour l'instant aujourd'hui",
  },
});
