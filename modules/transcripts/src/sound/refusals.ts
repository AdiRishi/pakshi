import { staffRefusal, type Words } from "@repo/module/runtime";

const again: Words = {
  en: "Export it again as MP4 with AAC sound, or as MP3.",
  fr: "Exportez-le à nouveau en MP4 avec un son AAC, ou en MP3.",
};
const because = (why: Words) =>
  staffRefusal("invalid", { en: `${why.en} ${again.en}`, fr: `${why.fr} ${again.fr}` });

export const gone = () =>
  staffRefusal("not_found", {
    en: "This recording isn't there any more.",
    fr: "Cet enregistrement n'est plus là.",
  });

/** The file is damaged, or it isn't what it says. */
export const cantRead = () =>
  because({
    en: "Pakshi can't read this file. It may be damaged.",
    fr: "Pakshi ne peut pas lire ce fichier. Il est peut-être endommagé.",
  });

export const notComplete = () =>
  staffRefusal("invalid", {
    en: "The end of this file is missing, as after a download that was interrupted. Upload the whole file.",
    fr: "Il manque la fin de ce fichier, comme après un téléchargement interrompu. Envoyez le fichier entier.",
  });

export const noSound = () =>
  staffRefusal("invalid", { en: "This film has no sound.", fr: "Ce film n'a pas de son." });

export const tooLong = () =>
  staffRefusal("invalid", {
    en: "This file says that it is longer than a day. Cut it into shorter ones, or export it again if that isn't true.",
    fr: "Ce fichier dit qu'il dure plus d'un jour. Découpez-le en plusieurs, ou exportez-le à nouveau si ce n'est pas vrai.",
  });

/** For a file that the model would have to hear in one go. `why` says what stops Pakshi from cutting it. */
export const tooLargeAtOnce = (why: Words) =>
  because({
    en: `${why.en} So Pakshi can't cut it into pieces, and it is too long to hear in one go.`,
    fr: `${why.fr} Pakshi ne peut donc pas le découper, et il est trop long pour être écouté en une fois.`,
  });
