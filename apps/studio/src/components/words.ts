import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    search: "Search",
    searchIn: (what: string) => `Search ${what}`,
    clearSearch: "Clear the search",
    nothingFound: "Nothing found",
    nothingFits: "Nothing fits what you're looking for.",
    showAll: "Show all",
    more: "Show more",
    loading: "Loading",
    notLoaded: "This couldn't be loaded",
    notFound: "This page isn't here",
    retry: "Try again",
    cancel: "Cancel",
    download: "Download",

    leaveTitle: "Leave without saving?",
    leaveHelp: "What you changed isn't saved, and it will be lost.",
    fileLeaveTitle: "A file is still on its way",
    fileLeaveHelp: "It stops if you leave now. Choose the same file again later, and it goes on.",
    leave: "Leave",
    stay: "Stay here",
  },
  fr: {
    search: "Rechercher",
    searchIn: (what) => `Rechercher dans ${what}`,
    clearSearch: "Effacer la recherche",
    nothingFound: "Aucun résultat",
    nothingFits: "Rien ne correspond à ce que vous cherchez.",
    showAll: "Tout afficher",
    more: "Afficher la suite",
    loading: "Chargement",
    notLoaded: "Impossible de charger cette page",
    notFound: "Cette page n'est pas ici",
    retry: "Réessayer",
    cancel: "Annuler",
    download: "Télécharger",

    leaveTitle: "Quitter sans enregistrer ?",
    leaveHelp: "Vos modifications ne sont pas enregistrées et seront perdues.",
    fileLeaveTitle: "Un fichier est encore en route",
    fileLeaveHelp:
      "L'envoi s'arrête si vous partez maintenant. Choisissez le même fichier plus tard, et il reprend.",
    leave: "Quitter",
    stay: "Rester ici",
  },
});
