import { inLanguages } from "../../words";

export const workflowWords = inLanguages({
  en: {
    title: "Workflow limits",
    purpose: "Workflow pool",
    starts: "Live starts per minute",
    open: "Live open runs",
    previewStarts: "Preview starts per minute",
    previewOpen: "Preview open runs",
    description:
      "Restarts count as starts. All previews of a site share a pool. Runtime jobs have separate limits.",
    minuteHelp:
      "Enter starts per minute. Leave a field empty for no limit. Zero pauses new starts.",
    openHelp:
      "Enter the number of runs that can stay open. Leave a field empty for no limit. Zero pauses new starts.",
    undoHelp: "Review the previous limits with the current counts.",
    reset: "Minute ends",
    noReset:
      "Places free up as runs finish. Runs that started before tracking began still use site capacity but are missing from these counts.",
    remaining: "Available",
    confirm: "Review workflow limits",
    consequence: "New starts and restarts wait for capacity. Active runs continue.",
    local: (n: number) => `Sites with no capacity left (${n})`,
    fallback: "Queued workflows wait until both limits allow a start.",
    remedy: "Ask the installation administrator to review workflow limits.",
    transferred: "Counts include an earlier owner. Only available capacity is shown.",
    count: (used: string, limit: string, refused: string) =>
      `${used} used · ${limit} · ${refused} deferred attempts`,
  },
  fr: {
    title: "Limites des workflows",
    purpose: "Groupe de workflows",
    starts: "Démarrages par minute en production",
    open: "Exécutions en cours en production",
    previewStarts: "Démarrages par minute en aperçu",
    previewOpen: "Exécutions en cours en aperçu",
    description:
      "Les redémarrages comptent aussi. Tous les aperçus du site partagent les mêmes quotas. Les tâches du Runtime ont leurs propres limites.",
    minuteHelp:
      "Indiquez le nombre de démarrages par minute. Un champ vide ne fixe aucune limite. Zéro suspend les démarrages.",
    openHelp:
      "Indiquez le nombre maximal d’exécutions simultanées. Un champ vide ne fixe aucune limite. Zéro suspend les démarrages.",
    undoHelp: "Vérifiez les limites précédentes avec les compteurs actuels.",
    reset: "Fin de la minute",
    noReset:
      "Chaque exécution terminée libère une place. Les exécutions lancées avant le début du suivi occupent des places sur le site sans apparaître dans ces compteurs.",
    remaining: "Disponibles",
    confirm: "Vérifier les limites des workflows",
    consequence:
      "Les démarrages et redémarrages attendent une place. Les exécutions en cours continuent.",
    local: (n) => `Sites sans capacité restante (${n})`,
    fallback: "Les workflows attendent que les deux limites permettent un démarrage.",
    remedy: "Demandez à l’administrateur de vérifier les limites des workflows.",
    transferred:
      "Les compteurs incluent un ancien propriétaire. Seule la capacité disponible est affichée.",
    count: (used, limit, refused) =>
      `${used} utilisés · ${limit} · ${refused} tentatives reportées`,
  },
});
