import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "media.changed": "Quelqu'un vient de modifier ce fichier. Regardez-le avant de continuer.",
  "media.gone": "Ce fichier n'est plus là.",
  "media.held":
    "Quelque chose en dehors du site utilise ce fichier, comme une commande. Il reste donc tel quel.",
  "media.needsDocument": "Seul un autre fichier qui n'est pas une image peut le remplacer.",
  "media.needsPicture": "Seule une autre image peut remplacer une image.",
  "media.noFormer": "Il n'y a plus d'ancien fichier.",
  "media.noUpload": "Le nouveau fichier n'est pas arrivé. Choisissez-le à nouveau.",
  "media.used": "Le site utilise ce fichier, il ne peut donc pas être supprimé.",
  "upload.brokenPart": "Cette partie n'est pas arrivée en entier. Renvoyez-la.",
  "upload.gone":
    "Cet envoi a été annulé ou a duré trop longtemps. Choisissez le fichier à nouveau.",
  "upload.noPart": "Ce fichier n'a pas cette partie.",
  "upload.unfinished":
    "Il manque encore des parties de ce fichier. Choisissez-le à nouveau pour envoyer le reste.",
});
