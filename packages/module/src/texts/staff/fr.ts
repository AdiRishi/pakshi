import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  code: "Entrez le code que votre application d'authentification affiche.",
  connectApp: "Reliez d'abord une application d'authentification dans votre compte.",
  doneAlready: "Une autre fenêtre l'a déjà fait.",
  field: "Votre rôle ne permet pas de changer « {label} ». Un propriétaire du site le peut.",
  role: "Votre rôle ne le permet pas. Un propriétaire du site peut le changer.",
});
