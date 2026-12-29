import { inLanguages } from "../../i18n/words.ts";

export const batchWords = inLanguages({
  en: {
    review: (count: string) => `Review ${count} selected`,
    check: "Confirm batch handover",
    confirm: "Confirm collection",
    frozen: "Only these parcels will be marked as sent. New orders stay in the queue.",
    blocked: "Left out of this batch",
    changed: "Check this order and its label before sending.",
    edit: "Change selection or tracking",
    results: "Batch results",
    retry: (name: string) => `Retry #${name}`,
    retryMany: (count: string) => `Retry ${count} failed parcels`,
    failed: "Update failed",
    allSent: "All selected parcels recorded.",
    back: "Back to orders",
  },
  fr: {
    review: (count) => `Vérifier la sélection (${count})`,
    check: "Confirmer la remise des colis",
    confirm: "Confirmer la prise en charge",
    frozen:
      "Seuls ces colis seront marqués comme envoyés. Les nouvelles commandes restent dans la liste.",
    blocked: "Exclus de cet envoi",
    changed: "Vérifiez la commande et son étiquette avant l’envoi.",
    edit: "Modifier la sélection ou le suivi",
    results: "Résultats de l’envoi",
    retry: (name) => `Réessayer pour la commande n° ${name}`,
    retryMany: (count) => `Réessayer pour les colis en échec (${count})`,
    failed: "Échec de la mise à jour",
    allSent: "Tous les colis sélectionnés ont été enregistrés.",
    back: "Retour aux commandes",
  },
});
