import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "upload.brokenPart": "Cette partie n'est pas arrivée en entier. Renvoyez-la.",
  "upload.gone":
    "Cet envoi a été annulé ou a duré trop longtemps. Choisissez le fichier à nouveau.",
  "upload.noPart": "Ce fichier n'a pas cette partie.",
  "upload.unfinished":
    "Il manque encore des parties de ce fichier. Choisissez-le à nouveau pour envoyer le reste.",
});
