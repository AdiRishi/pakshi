import { translation } from "@repo/definition/texts";

const en = {
  "code.changed": "A colleague has changed or archived this promotion. Look at it again.",
  "code.empty": "Write a code.",
  "code.noneLeft": "The old code has no uses left. Choose a limit for the new one.",
  "code.taken": "Another promotion in this market has this code already.",
  "did.pricing.archive_promotion": "Archived the promotion {thing}",
  "did.pricing.save_promotion": "Saved the promotion {thing}",
  "log.amount": "Amount off",
  "log.combines": "Also with list prices",
  "log.ends": "Ends",
  "log.least": "Only from",
  "log.most": "How many times",
  "log.percent": "Percent off",
  "log.starts": "Starts",
  "time.backwards": "Choose an end after the start.",
  "price.wrong": "Write an amount in {currency}, and none below zero.",
} as const;

const fr = translation<typeof en>()({
  "code.changed": "Quelqu'un a modifié ou archivé cette promotion. Regardez-la à nouveau.",
  "code.empty": "Écrivez un code.",
  "code.noneLeft": "L'ancien code n'a plus d'utilisations. Choisissez une limite pour le nouveau.",
  "code.taken": "Une autre promotion de ce marché a déjà ce code.",
  "did.pricing.archive_promotion": "A archivé la promotion {thing}",
  "did.pricing.save_promotion": "A enregistré la promotion {thing}",
  "log.amount": "Montant",
  "log.combines": "Aussi avec les listes de prix",
  "log.ends": "Fin",
  "log.least": "À partir de",
  "log.most": "Nombre de fois",
  "log.percent": "Pourcentage",
  "log.starts": "Début",
  "time.backwards": "Choisissez une fin après le début.",
  "price.wrong": "Indiquez un montant en {currency}, pas en dessous de zéro.",
});

export const codes = { en, fr };
