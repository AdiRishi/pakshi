import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    when: "When",
    periods: {
      today: "Today",
      yesterday: "Yesterday",
      week: "This week",
      lastWeek: "Last week",
      month: "This month",
      lastMonth: "Last month",
      lastQuarter: "Last quarter",
      year: "This year",
      lastYear: "Last year",
    },
    other: "Other days",
    days: "From and until",
    these: "These days",
    before: "The time before",
    than: "than the time before",
    weekFrom: (day: string) => `Week from ${day}`,
  },
  fr: {
    when: "Quand",
    periods: {
      today: "Aujourd'hui",
      yesterday: "Hier",
      week: "Cette semaine",
      lastWeek: "La semaine dernière",
      month: "Ce mois-ci",
      lastMonth: "Le mois dernier",
      lastQuarter: "Le trimestre dernier",
      year: "Cette année",
      lastYear: "L'année dernière",
    },
    other: "D'autres jours",
    days: "Du et au",
    these: "Ces jours",
    before: "La période d'avant",
    than: "que la période d'avant",
    weekFrom: (day) => `Semaine du ${day}`,
  },
});
