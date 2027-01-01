import { inLanguages } from "../../words";

export const storageWords = inLanguages({
  en: {
    title: "Managed file storage",
    description:
      "Uploads reserve their full size. Replaced files and deleted files still needed for recovery count until removed from storage. There is no scheduled reset.",
    help: "Enter bytes. Leave a field empty to track usage without a limit. Zero stops new uploads. All previews of a site share one allowance. Both live sites and previews count toward shared limits.",
    live: "Live files",
    previews: "All previews of a site",
    partial:
      "Some sites have no inventory yet. Shared usage can be higher after those sites report.",
    cap: (value: string) => `Limit of ${value} bytes`,
    pending: "Waiting for the first file inventory",
    reserved: (value: string) => value + " reserved",
    remaining: "Bytes available",
    defaultSite: "Live site default",
    siteLimit: "Live site limit",
    site: "Per live site",
    used: "Live files",
    undoHelp: "Review the previous limits against current storage and reservations.",
    confirm: "Review file storage limits",
    consequence:
      "New uploads must fit. Existing uploads can finish. Backups and invoices keep their own storage.",
    local: (n: number) => `Live sites with no space left (${n})`,
    fullPreviews: (n: number) => `Sites with no preview space left (${n})`,
    fallback:
      "People can still read, export and delete files. Cancel unfinished uploads to free space or ask the administrator to raise the limit.",
    scope: "These limits exclude image variants, builds, backups and the database.",
  },
  fr: {
    title: "Stockage des fichiers gérés",
    description:
      "Chaque envoi réserve sa taille totale. Les fichiers remplacés ou supprimés comptent tant que la restauration les exige. Aucune remise à zéro n’est prévue.",
    help: "Indiquez des octets. Un champ vide permet le suivi sans limite. Zéro bloque les nouveaux envois. Les aperçus d’un site partagent un quota. Les sites en ligne et les aperçus comptent dans les quotas communs.",
    live: "Fichiers en ligne",
    previews: "Tous les aperçus d’un site",
    partial:
      "Certains sites n’ont pas encore transmis leur inventaire. Les totaux peuvent augmenter à sa réception.",
    cap: (value) => `Limite de ${value} octets`,
    pending: "En attente du premier inventaire des fichiers",
    reserved: (value) => value + " réservés",
    remaining: "Octets disponibles",
    defaultSite: "Site en ligne par défaut",
    siteLimit: "Limite du site en ligne",
    site: "Par site en ligne",
    used: "Fichiers en ligne",
    undoHelp: "Comparez les limites précédentes au stockage et aux réservations en cours.",
    confirm: "Vérifier les limites de stockage",
    consequence:
      "Les nouveaux fichiers doivent tenir dans l’espace disponible. Les envois en cours peuvent se terminer. Les sauvegardes et factures conservent leur propre stockage.",
    local: (n) => `Sites en ligne sans espace disponible (${n})`,
    fullPreviews: (n) => `Sites sans espace pour les aperçus (${n})`,
    fallback:
      "La lecture, l’export et la suppression restent possibles. Annulez les envois inachevés pour libérer de l’espace ou demandez à l’administrateur d’augmenter la limite.",
    scope:
      "Ces limites excluent les variantes d’images, les versions du site, les sauvegardes et la base de données.",
  },
});
