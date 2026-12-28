import { translation } from "@repo/definition/texts";

const en = {
  "did.ways_to_pay.save_deposit": "Changed {thing}",
  "ways.deposit": "the online deposit",
  "ways.rate": "Deposit in basis points",
  "ways.changed": "The deposit setting changed. Check it again.",
  "did.ways_to_pay.save_cash": "Changed {thing}",
  "ways.cash": "cash on delivery",
  "log.isOn": "Switched on",
  "log.fee": "Fee",
  "log.largest": "Largest order",
} as const;

const fr = translation<typeof en>()({
  "did.ways_to_pay.save_deposit": "A modifié {thing}",
  "ways.deposit": "l'acompte en ligne",
  "ways.rate": "Acompte en points de base",
  "ways.changed": "Le taux de l’acompte a changé. Vérifiez-le de nouveau.",
  "did.ways_to_pay.save_cash": "A modifié {thing}",
  "ways.cash": "le paiement à la livraison",
  "log.isOn": "Activé",
  "log.fee": "Frais",
  "log.largest": "Commande maximale",
});

export const ways = { en, fr };
