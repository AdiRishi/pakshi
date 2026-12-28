import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "media.gone": "Ce fichier n'est plus là.",
  "media.noFormer": "Cet ancien fichier n'est plus là.",
  "media.noUpload": "Le nouveau fichier n'est pas arrivé. Choisissez-le à nouveau.",
  "media.saysOther":
    "Le nouveau fichier est déjà à sa place, avec une autre description que celle-ci. Fermez ceci pour modifier la description.",
  "media.used": "Le site utilise ce fichier, il ne peut donc pas être supprimé.",
  "upload.brokenPart": "Cette partie n'est pas arrivée en entier. Renvoyez-la.",
  "upload.gone":
    "Cet envoi a été annulé ou a duré trop longtemps. Choisissez le fichier à nouveau.",
  "upload.noPart": "Ce fichier n'a pas cette partie.",
  "upload.unfinished":
    "Il manque encore des parties de ce fichier. Choisissez-le à nouveau pour envoyer le reste.",
});
