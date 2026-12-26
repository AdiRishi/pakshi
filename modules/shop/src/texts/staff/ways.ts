import { translation } from "@repo/definition/texts";

const en = {
  "did.ways_to_pay.save_cash": "Changed {thing}",
  "ways.cash": "cash on delivery",
  "log.isOn": "Switched on",
  "log.fee": "Fee",
  "log.largest": "Largest order",
} as const;

const fr = translation<typeof en>()({
  "did.ways_to_pay.save_cash": "A modifié {thing}",
  "ways.cash": "le paiement à la livraison",
  "log.isOn": "Activé",
  "log.fee": "Frais",
  "log.largest": "Commande maximale",
});

export const ways = { en, fr };
