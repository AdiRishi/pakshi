import { translation } from "@repo/definition/texts";

const en = {
  "code.gone": "This code isn't there any more. Somebody has deleted it.",
  "code.taken": "There is a code with this name already.",
  "did.shop.delete_code": "Deleted the discount code {thing}",
  "did.shop.save_code": "Changed the discount code {thing}",
  "log.amount": "Amount off",
  "log.ends": "Ends",
  "log.least": "Only from",
  "log.most": "How many times",
  "log.percent": "Percent off",
  "log.starts": "Starts",
  "price.wrong": "Write an amount in {currency}, and none below zero.",
} as const;

const fr = translation<typeof en>()({
  "code.gone": "Ce code n'existe plus. Quelqu'un l'a supprimé.",
  "code.taken": "Il y a déjà un code avec ce nom.",
  "did.shop.delete_code": "A supprimé le code de réduction {thing}",
  "did.shop.save_code": "A modifié le code de réduction {thing}",
  "log.amount": "Montant",
  "log.ends": "Fin",
  "log.least": "À partir de",
  "log.most": "Nombre de fois",
  "log.percent": "Pourcentage",
  "log.starts": "Début",
  "price.wrong": "Indiquez un montant en {currency}, pas en dessous de zéro.",
});

export const codes = { en, fr };
