import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "address.taken": "Il existe déjà un compte avec cette adresse.",
  "did.accounts.add": "A ajouté {thing}",
  "did.accounts.change": "A modifié {thing}",
  "did.accounts.create": "A ajouté {thing}",
  "did.accounts.delete": "A supprimé un compte",
  "did.accounts.invite": "A invité {thing} à se connecter",
  "did.accounts.update": "A modifié {thing}",
  "field.locked":
    "Votre rôle ne permet pas de changer « {label} ». Un propriétaire du site le peut.",
  "find.people": "Personnes",
  "log.name": "Nom",
  "person.changed": "Ce compte a changé entre-temps. Ouvrez-le à nouveau pour voir.",
  "person.gone": "Ce compte n'existe plus.",
});
