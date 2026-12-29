import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    done: (action: string) => `Done: ${action}`,
    live: (language: string) =>
      `These actions use the published version in ${language}. Draft changes are excluded.`,
    changed: "This entry changed. Review the published version before trying again.",
    cancel: "Cancel",
  },
  fr: {
    done: (action) => `Fait : ${action}`,
    live: (language) =>
      `Ces actions utilisent la version publiée en ${language}. Les modifications du brouillon sont exclues.`,
    changed: "Cette entrée a changé. Vérifiez la version publiée avant de réessayer.",
    cancel: "Annuler",
  },
});
