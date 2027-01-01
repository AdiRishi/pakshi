import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "file.full":
    "Espace insuffisant pour ce fichier. Essayez un fichier plus petit ou demandez plus d’espace au propriétaire du site.",
  "file.unavailable": "Impossible de vérifier l’espace disponible. Réessayez plus tard.",
  "file.empty": "Ce fichier est vide.",
  "file.tooLarge": "Ce fichier dépasse {size} Mo.",
  "file.tooLargeAtOnce": "Ce fichier est trop lourd pour arriver en une fois.",
  "image.damaged": "Cette image est abîmée.",
  "image.heic": "Les navigateurs n'affichent pas les photos HEIC. Exportez-la d'abord en JPEG.",
  "image.kinds": "Utilisez une image JPEG, PNG, WebP, GIF ou AVIF.",
  "image.none": "Ce n'est pas une image, ou elle est abîmée.",
  "image.tooLong": "Cette image fait plus de {pixels} pixels de long. Réduisez-la.",
  "file.kind": "Ce fichier est de type {kind}. Utilisez {allowed}.",
});
