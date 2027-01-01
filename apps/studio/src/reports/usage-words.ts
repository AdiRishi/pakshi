import { frenchVerificationLabels } from "@repo/definition/wire";

import { inLanguages } from "../i18n/words.ts";

const labels = new Map([
  ...frenchVerificationLabels,
  ["analytics.events", "Lignes acceptées par le flux"],
  ["analytics.ingested", "Volume JSON accepté"],
  ["analytics.queries", "Tentatives de requête Basin SQL"],
  ["analytics.scanned", "Données compressées analysées"],
  ["search.remote", "Tentatives de recherche à distance"],
  ["email.attempted", "Tentatives d’envoi de courriels"],
  ["email.accepted", "Messages acceptés par le fournisseur"],
  ["audio.submitted", "Audio envoyé"],
  ["files.stored", "Stockage des fichiers gérés"],
]);

type UnitForms = readonly [singular: string, plural: string];

export const words = inLanguages({
  en: {
    protection: "Turnstile checks submissions to",
    labels: new Map<string, string>(),
    units: new Map<string, UnitForms>([
      ["requests", ["request", "requests"]],
      ["events", ["event", "events"]],
      ["messages", ["message", "messages"]],
      ["seconds", ["second", "seconds"]],
      ["bytes", ["byte", "bytes"]],
    ]),
    compare: "Compare periods of",
    days: (count: number) => (count === 1 ? "1 day" : `${count} days`),
    measured: "Measurement",
    today: "Today so far",
    open: "Partial day",
    latestCompleted: "Last full period",
    previousCompleted: "Previous period",
    change: "Change",
    noChange: "No comparison",
    explanation: "Only full UTC days with complete, up-to-date readings are compared.",
    estimates:
      "Estimates use list prices before allowances. The subtotal includes only priced measurements.",
    subtotal: "Estimated subtotal",
    noEstimate: "No estimate",
    partial: "Partial",
    stale: "Stale",
    unavailable: "Unavailable",
    gap: "Restore gap",
    restored: (time: string) => `Site restored ${time}. Some earlier readings may be missing.`,
    oldest: (time: string) => `Oldest reading ${time}`,
    refreshed: (time: string) => `Refreshed ${time}.`,
    current: "Current",
    peak: "Peak",
    integral: "byte-milliseconds",
  },
  fr: {
    protection: "Turnstile vérifie les envois vers",
    labels,
    units: new Map<string, UnitForms>([
      ["requests", ["requête", "requêtes"]],
      ["events", ["événement", "événements"]],
      ["messages", ["message", "messages"]],
      ["seconds", ["seconde", "secondes"]],
      ["bytes", ["octet", "octets"]],
    ]),
    compare: "Comparer des périodes de",
    days: (count) => (count === 1 ? "1 jour" : `${count} jours`),
    measured: "Mesure",
    today: "Aujourd’hui",
    open: "Journée partielle",
    latestCompleted: "Dernière période complète",
    previousCompleted: "Période précédente",
    change: "Évolution",
    noChange: "Aucune comparaison",
    explanation:
      "Seules les journées UTC entières dont les relevés sont complets et à jour sont comparées.",
    estimates:
      "Les estimations utilisent les tarifs avant déduction des quotas inclus. Le sous-total ne comprend que les mesures à tarif connu.",
    subtotal: "Sous-total estimé",
    noEstimate: "Sans estimation",
    partial: "Partiel",
    stale: "Ancien",
    unavailable: "Indisponible",
    gap: "Données perdues à la restauration",
    restored: (time) => `Site restauré le ${time}. Certains relevés antérieurs peuvent manquer.`,
    oldest: (time) => `Premier relevé le ${time}`,
    refreshed: (time) => `Actualisé le ${time}.`,
    current: "Actuel",
    peak: "Maximum",
    integral: "octets-millisecondes",
  },
});
