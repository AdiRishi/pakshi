import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    periods: { today: "Today", week: "Last 7 days", month: "Last 30 days", year: "Last 12 months" },
    visits: "Visits",
    views: "Page views",
    help: "A visit starts when someone comes to the site. Reading five pages in one visit counts as five views.",
    pages: "Views by page",
    websites: "Visits from other websites",
    countries: "Visits by country",
    other: "Other",
    none: "No page views in this period",
    overTime: "Visits over time",
  },
  fr: {
    periods: {
      today: "Aujourd'hui",
      week: "7 derniers jours",
      month: "30 derniers jours",
      year: "12 derniers mois",
    },
    visits: "Visites",
    views: "Pages vues",
    help: "Une visite commence quand une personne arrive sur le site. Si elle lit cinq pages en une visite, on compte cinq pages vues.",
    pages: "Vues par page",
    websites: "Visites depuis d'autres sites",
    countries: "Visites par pays",
    other: "Autres",
    none: "Aucune page vue pendant cette période",
    overTime: "Évolution des visites",
  },
});
