import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  code: "Entrez le code que votre application d'authentification affiche.",
  connectApp: "Reliez d'abord une application d'authentification dans votre compte.",
  "did.action": "A exécuté « {thing} »",
  doneAlready: "Une autre fenêtre l'a déjà fait.",
  field: "Votre rôle ne permet pas de changer « {label} ». Un propriétaire du site le peut.",
  unseen:
    "« {label} » a un montant que votre rôle ne montre pas, et il ne peut pas être copié. Retirez-le, ou demandez à quelqu'un qui voit l'argent.",
  role: "Votre rôle ne le permet pas. Un propriétaire du site peut le changer.",
});
