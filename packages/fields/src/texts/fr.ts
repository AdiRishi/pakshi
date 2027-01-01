import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  amount: "Écrivez un montant en {currency} sans signe entre les milliers, par exemple 1250.",
  amountEach: "Écrivez un montant pour chaque devise.",
  date: "Choisissez une date.",
  decimals: "Utilisez {most} décimales au plus.",
  email: "Écrivez une adresse e-mail, comme asha@example.com.",
  fileGone: "Ce fichier n'est plus là. Choisissez-le à nouveau.",
  letters: "Utilisez des lettres ou des chiffres.",
  noPicture: "Choisissez une image, ou retirez cette partie.",
  notHere: "Cette valeur ne convient pas.",
  number: "Écrivez un nombre sans signe entre les milliers, par exemple 1250.",
  option: "Choisissez une des options.",
  phone: "Écrivez un numéro de téléphone.",
  required: "Remplissez ce champ.",
  skippedTime: "Choisissez une autre heure. Celle-ci n'existe pas au changement d'heure.",
  subtitles: "Ce fichier n'a pas de sous-titres. Choisissez-en un qui se termine par .vtt ou .srt.",
  time: "Écrivez une heure, comme 18:30.",
  tooFew: "Il en faut au moins {least}. Il y en a {has}.",
  tooFewNone: "Ajoutez-en au moins {least}. Il n'y en a pas encore.",
  tooLarge: "Le maximum est {most}.",
  tooLong: "Utilisez {most} caractères au plus. Il y en a {has}.",
  tooMany: "Gardez-en {most} au plus. Il y en a {has}.",
  tooSmall: "Le minimum est {least}.",
  url: "Écrivez une adresse web, comme https://example.com.",
  wholeNumber: "Écrivez un nombre entier.",
  at: "{place} : {why}",
  atIn: "{place} ({language}) : {why}",
  yes: "Oui",
  no: "Non",
});
