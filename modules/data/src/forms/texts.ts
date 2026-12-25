import type { Speech } from "../values/reasons.ts";

const english = {
  title: "This wasn't sent",
  check: "Please correct this and send it again.",
  back: "Go back",
  elsewhere: "This form was sent from another website.",
  trap: "Leave the hidden box empty and send it again.",
  tooFast: "That was very quick. Please send it again.",
  tooOften: "This was sent too often from your network. Please try again later.",
  tooLarge: "These files are too large. Please choose smaller ones.",
  unreadable: "This couldn't be read. Please go back and send it again.",
  preview: "This is a preview, so nothing was sent.",
  gone: "This form isn't here any more.",
  another: "Choose another one.",
};
export type FormText = keyof typeof english;

const french: Record<FormText, string> = {
  title: "Rien n'a été envoyé",
  check: "Corrigez ceci, puis renvoyez le formulaire.",
  back: "Retour",
  elsewhere: "Ce formulaire vient d'un autre site.",
  trap: "Laissez vide la case cachée, puis renvoyez le formulaire.",
  tooFast: "C'était très rapide. Renvoyez le formulaire.",
  tooOften: "Trop d'envois depuis votre réseau. Réessayez plus tard.",
  tooLarge: "Ces fichiers sont trop lourds. Choisissez-en de plus petits.",
  unreadable: "Le formulaire n'a pas pu être lu. Revenez en arrière et renvoyez-le.",
  preview: "Ceci est un aperçu, rien n'a été envoyé.",
  gone: "Ce formulaire n'existe plus.",
  another: "Choisissez autre chose.",
};

export const formTexts: Record<Speech, Record<FormText, string>> = { en: english, fr: french };
