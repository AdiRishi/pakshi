import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "address.taken": "Il existe déjà un compte avec cette adresse.",
  "field.locked":
    "Votre rôle ne permet pas de changer « {label} ». Un propriétaire du site le peut.",
  "person.changed": "Ce compte a changé entre-temps. Ouvrez-le à nouveau pour voir.",
  "person.gone": "Ce compte n'existe plus.",
});
