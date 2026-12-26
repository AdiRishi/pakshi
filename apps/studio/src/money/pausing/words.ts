import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    pause: "Pause…",
    pauseConfirm: "Pause it",
    title: (membership: string) => `Pause “${membership}”?`,
    until: "Goes on again on",
    untilHint: "At most a year ahead.",
    consequence: (name: string) =>
      `From now on it opens nothing for ${name}, and nothing is charged. What they have paid for is still there on that day. They get an email.`,
    done: "It's paused",
    goOn: "End the pause",
    goOnTitle: "End the pause now?",
    goOnWhy: "It opens again at once, and the next payment comes earlier.",
    goOnDone: "It goes on",
  },
  fr: {
    pause: "Mettre en pause…",
    pauseConfirm: "Mettre en pause",
    title: (membership: string) => `Mettre « ${membership} » en pause ?`,
    until: "Reprend le",
    untilHint: "Dans un an au plus.",
    consequence: (name: string) =>
      `Dès maintenant, cela n'ouvre plus rien pour ${name}, et rien n'est débité. Le temps déjà payé sera toujours là ce jour-là. Un e-mail part à cette personne.`,
    done: "C'est en pause",
    goOn: "Finir la pause",
    goOnTitle: "Finir la pause maintenant ?",
    goOnWhy: "L'accès revient aussitôt, et le prochain paiement arrive plus tôt.",
    goOnDone: "Cela continue",
  },
});
