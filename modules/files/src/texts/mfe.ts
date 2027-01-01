import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const mfe = translation<typeof en>()({
  "file.full":
    "Pena ase plas pou sa fisie-la. Eseye avek enn pli tipti fisie ouswa demann proprieter sit-la plis plas.",
  "file.unavailable": "Pa finn kapav verifie plas disponib. Reesey pli tar.",
  "file.empty": "Sa fisie-la vid.",
  "file.kind": "Sa fisie-la {kind}. Servi {allowed}.",
  "file.tooLarge": "Sa fisie-la depas {size} MB.",
  "file.tooLargeAtOnce": "Sa fisie-la tro gro pou avoy enn sel kou.",
  "image.damaged": "Sa zimaz-la abime.",
  "image.heic": "Navigater pa kapav montre foto HEIC. Fer li vinn enn JPEG avan.",
  "image.kinds": "Servi enn zimaz JPEG, PNG, WebP, GIF ouswa AVIF.",
  "image.none": "Sa pa enn zimaz, ouswa li abime.",
  "image.tooLong": "Sa zimaz-la depas {pixels} piksel. Fer li pli tipti.",
});
