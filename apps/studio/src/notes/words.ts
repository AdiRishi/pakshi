import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    notes: "Notes",
    write: "Write a note",
    note: "Note",
    help: "Only your team reads it.",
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
    help: "Seule votre équipe la lit.",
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
