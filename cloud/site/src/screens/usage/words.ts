import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    live: "Live usage",
    compare: "Compare periods of",
    days: (n: number) => (n === 1 ? "1 day" : `${n} days`),
    sort: "Rank sites by",
    latest: "Last full period",
    previous: "Previous period",
    today: "Partial day",
    change: "Recorded change",
    increase: "Largest increase",
    first: "Highest in the last full period",
    current: "Highest on the partial day",
    scope: "Only the current ownership period is shown. All times are UTC.",
    starts: (time: string) => `Current ownership began ${time}.`,
    read: (time: string) => `Checked ${time}`,
    refresh: "Refresh",
    failed: "Usage couldn't be updated. These are the previous readings. Try refreshing again.",
    totals: "Recorded across the sites shown",
    more: "Include more sites",
    limited: (n: number) =>
      `Rankings cover the first ${n} sites by name. More sites are available.`,
    noSites: "No sites to compare yet.",
    missing: "No readings",
    unverified: "Ownership unconfirmed",
    unavailable:
      "Pakshi couldn't verify current ownership. Check again after setup or transfer finishes.",
    empty: "No readings in these periods. Missing readings do not mean zero usage.",
    partial: "Partial",
    stale: "Stale",
    peak: (value: string) => `Peak ${value}`,
    oldest: (time: string) => `Oldest reading ${time}`,
    noEstimate: "Unpriced",
    estimate: (price: string) => `Estimate ${price}`,
    noChange: "No comparison",
    labels: new Map<string, string>(),
    units: new Map<string, string>(),
    how: "About these readings",
    attempts:
      "Each remote search page counts as one attempt, including retries. A recorded start does not confirm that the provider received it. Older Runtimes can miss attempts.",
    preview:
      "Dedicated previews have no remote search index. Release candidates use the live Runtime and count here.",
    gaps: "Partial periods can have gaps. Changes compare recorded quantities only. Both periods need readings under the same owner. Stale periods are excluded.",
    freshness:
      "Stale means a refresh failed or the partial day has no new reading for over an hour.",
    prices:
      "Estimates use list prices before allowances. Partial readings and readings without a matching price stay unpriced. Provider charges are unavailable.",
  },
  fr: {
    live: "Utilisation en production",
    compare: "Comparer des périodes de",
    days: (n) => (n === 1 ? "1 jour" : `${n} jours`),
    sort: "Classer les sites par",
    latest: "Dernière période entière",
    previous: "Période précédente",
    today: "Journée partielle",
    change: "Variation relevée",
    increase: "Plus forte hausse",
    first: "Dernière période entière",
    current: "Journée partielle",
    scope: "Seule la période du propriétaire actuel apparaît. Toutes les heures sont en UTC.",
    starts: (time) => `Propriétaire actuel depuis le ${time}.`,
    read: (time) => `Vérifié le ${time}`,
    refresh: "Actualiser",
    failed:
      "Impossible d'actualiser ces données. Les relevés précédents restent affichés. Réessayez.",
    totals: "Quantités relevées sur les sites affichés",
    more: "Inclure plus de sites",
    limited: (n) =>
      `Le classement couvre les ${n} premiers sites par ordre alphabétique. Il reste des sites à inclure.`,
    noSites: "Aucun site à comparer pour le moment.",
    missing: "Aucun relevé",
    unverified: "Propriété non confirmée",
    unavailable:
      "Pakshi n'a pas pu confirmer le propriétaire actuel. Réessayez après la configuration ou le transfert.",
    empty:
      "Aucun relevé pour ces périodes. Une absence de relevé ne signifie pas une utilisation nulle.",
    partial: "Partiel",
    stale: "Ancien",
    peak: (value) => `Maximum ${value}`,
    oldest: (time) => `Premier relevé le ${time}`,
    noEstimate: "Sans tarif",
    estimate: (price) => `Estimation de ${price}`,
    noChange: "Comparaison impossible",
    labels: new Map([["search.remote", "Tentatives de recherche à distance"]]),
    units: new Map([["requests", "requêtes"]]),
    how: "À propos des relevés",
    attempts:
      "Chaque page de recherche à distance compte pour une tentative, y compris les nouveaux essais. Le fournisseur peut ne pas avoir reçu la requête. Les anciens Runtimes peuvent omettre des tentatives.",
    preview:
      "Les aperçus dédiés n'ont pas d'index distant. Les versions candidates utilisent le Runtime de production et comptent ici.",
    gaps: "Les périodes partielles peuvent comporter des lacunes. La variation concerne les quantités relevées. Un relevé absent ou ancien ou un changement de propriétaire empêche la comparaison.",
    freshness:
      "Un relevé est ancien si une actualisation a échoué ou si le dernier relevé de la journée partielle date de plus d'une heure.",
    prices:
      "Les estimations utilisent les prix catalogue avant déduction des quotas inclus. Les relevés partiels ou sans tarif restent sans estimation. Les frais du fournisseur sont indisponibles.",
  },
});
