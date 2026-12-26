import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    notes: "Notes",
    write: "Write a note",
    note: "Note",
    help: "Only your team reads it. Don't name other people here, because erasing them doesn't delete this note.",
    failed: "The notes didn't load",
    tryAgain: "Try again",
    more: (count: number) =>
      count === 1 ? "One more note is further down." : `${count} more notes are further down.`,
    save: "Save note",
    saved: "Note saved",
    wrote: (name: string) => `${name} wrote a note`,
    about: (name: string) => `The note of ${name}`,
    delete: "Delete note",
    deleteTitle: "Delete this note?",
    deleteWhy: "Nobody can bring it back.",
    deleted: "Note deleted",
  },
  fr: {
    notes: "Notes",
    write: "Écrire une note",
    note: "Note",
    help: "Seule votre équipe la lit. N'y nommez personne d'autre, car effacer cette personne ne supprime pas la note.",
    failed: "Les notes n'ont pas pu être chargées",
    tryAgain: "Réessayer",
    more: (count) =>
      count === 1
        ? "Une autre note se trouve plus bas."
        : `${count} autres notes se trouvent plus bas.`,
    save: "Enregistrer la note",
    saved: "Note enregistrée",
    wrote: (name) => `${name} a écrit une note`,
    about: (name) => `La note de ${name}`,
    delete: "Supprimer la note",
    deleteTitle: "Supprimer cette note ?",
    deleteWhy: "Personne ne pourra la récupérer.",
    deleted: "Note supprimée",
  },
});
