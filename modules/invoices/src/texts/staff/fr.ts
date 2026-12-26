import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "did.invoices.download": "A téléchargé {thing}",
  "did.invoices.remove_issuer": "A retiré {thing} des émetteurs de factures",
  "did.invoices.save_issuer": "A modifié {thing} comme émetteur de factures",
  find: "Factures",
  gone: "Ce document n'existe plus.",
  "issuer.address": "Indiquez la rue et la ville. La loi les demande sur chaque facture.",
  "issuer.country": "Choisissez le pays de cette entreprise.",
  "issuer.fromOne": "Les numéros commencent à 1.",
  "issuer.gone": "Cet émetteur n'existe plus.",
  "issuer.hasBegun":
    "Pakshi a déjà émis des documents avec ces numéros. Ils continuent à partir de là, car aucun ne doit manquer.",
  "issuer.keeps": {
    one: "La loi de ce pays vous demande de conserver les factures au moins {count} an.",
    other: "La loi de ce pays vous demande de conserver les factures au moins {count} ans.",
  },
  "issuer.letters":
    "En Inde, un numéro ne contient que des lettres, des chiffres, des tirets et des barres obliques.",
  "issuer.month": "Choisissez un mois de 1 à 12.",
  "issuer.name": "Indiquez le nom légal de l'entreprise.",
  "issuer.needsMain": "Choisissez d'abord un autre émetteur principal.",
  "issuer.numbersTaken":
    "Ces numéros sont déjà utilisés. Écrivez autre chose devant le numéro, pour que deux documents n'aient jamais le même.",
  "issuer.placeTwice": "Un lieu est deux fois dans la liste.",
  "issuer.placeUnknown": "Un lieu de la liste a un pays que Pakshi ne connaît pas.",
  "issuer.taxNumber": "Un numéro {name} ressemble à {example}.",
  "issuer.tooLong": {
    one: "Un numéro peut y avoir {count} caractère. {example} est plus long.",
    other: "Un numéro peut y avoir {count} caractères. {example} est plus long.",
  },
  "issuer.width": "Un numéro a de 1 à 10 chiffres.",
  "job.issue": "Une facture n'a pas été émise",
  "job.keep": "Le PDF de {number} n'est pas encore créé",
  "job.keepAdvice": "L'acheteur peut déjà ouvrir et imprimer le document. Réessayez plus tard.",
  "job.other": "Les factures ont besoin d'un nouvel essai",
  "log.collects": "Collecte la taxe dans",
  "log.creditFormat": "Numéros des avoirs",
  "log.documents": { one: "{count} document", other: "{count} documents" },
  "log.footer": "Texte à la fin",
  "log.invoiceFormat": "Numéros des factures",
  "log.isMain": "Émetteur principal",
  "log.keepsFor": "Années de conservation",
  "log.legalName": "Nom légal",
  "log.nextCredit": "Prochain avoir",
  "log.nextInvoice": "Prochaine facture",
  "log.otherNumbers": "Autres numéros",
  "log.place": "Adresse",
  "log.taxNumberName": "Nom du numéro fiscal",
  "log.taxNumber": "Numéro fiscal",
  "log.yearStarts": "Premier mois de l'année fiscale",
  noDay: "Écrivez un jour comme 2026-12-31.",
  "owed.title": {
    one: "{count} facture attend le nom de votre entreprise",
    other: "{count} factures attendent le nom de votre entreprise",
  },
  "owed.why": "Indiquez qui émet les factures, et Pakshi émet celles qui attendent.",
  "print.usedUp":
    "Cloudflare ne crée plus de PDF pour le moment, car ce compte a atteint sa limite. Pakshi réessaie de lui-même.",
  "sameNumber.advice":
    "Les données de ce site sont revenues à un moment antérieur, et ce numéro a été donné entre-temps à un second acheteur. Demandez à votre comptable lequel des deux documents demande un avoir.",
  "sameNumber.title": "Deux documents ont le numéro {number}",
  tooMany: "Choisissez au plus {most} documents à la fois, par exemple ceux d'un mois.",
});
