import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  account:
    "Votre identifiant de marchand, en lettres et en chiffres. Il est en haut à droite dans le tableau de bord de Razorpay.",
  keyId:
    "La clé qui commence par rzp_live_, ou par rzp_test_ pour un essai. Dans Razorpay, ouvrez Account & Settings, puis API keys, et générez une clé.",
  keySecret:
    "Le secret qui va avec la clé. Razorpay ne le montre qu'une fois, quand il génère la clé.",
  webhookSecret:
    "Un long mot de passe que vous inventez. Dans Razorpay, ouvrez Account & Settings, puis Webhooks, ajoutez l'adresse de ce site pour les avis, et tapez-y le même mot de passe.",
});
