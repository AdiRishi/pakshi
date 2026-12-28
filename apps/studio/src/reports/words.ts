import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    refresh: "Refresh",
    download: "Download",
    dataFrom: (when: string, zone: string) => `Data from ${when}, ${zone} time.`,
    notRefreshed: "The report wasn't refreshed",
    older: (when: string) => `You still see the data from ${when}.`,
    none: "Nothing to report",
    noneHelp: "This report has no rows at the moment.",
    cut: (count: string) => `Only the first ${count} rows are shown`,
    cutHelp: "The report has more. The download has all of them.",
    rows: (count: number, written: string) => `${written} ${count === 1 ? "row" : "rows"}`,
  },
  fr: {
    refresh: "Actualiser",
    download: "Télécharger",
    dataFrom: (when, zone) => `Données relevées ${when}, heure du fuseau ${zone}.`,
    notRefreshed: "Le rapport n'a pas été actualisé",
    older: (when) => `Vous voyez encore les données relevées ${when}.`,
    none: "Rien à signaler",
    noneHelp: "Ce rapport n'a aucune ligne pour le moment.",
    cut: (count) => `Seules les ${count} premières lignes sont affichées`,
    cutHelp: "Le rapport en a d'autres. Le fichier téléchargé les contient toutes.",
    rows: (count, written) => `${written} ${count < 2 ? "ligne" : "lignes"}`,
  },
});
