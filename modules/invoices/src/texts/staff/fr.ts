import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  notReady:
    "Certains de ces documents sont en attente, et leurs acheteurs ne peuvent pas encore les avoir. Filtrez la liste par « Prêt » pour télécharger les autres.",
  "confirm.title": "Quel numéro de facture vient ensuite ?",
  "confirm.why":
    "Le site a été remis en place à partir d'une sauvegarde, et personne ici ne sait quels numéros les acheteurs ont reçus depuis. Les factures attendent que vous le disiez.",
  "did.invoices.confirm_numbers": "A dit quels numéros de facture viennent ensuite",
  "issuer.changed":
    "Les données ou les numéros ont changé. Vérifiez les valeurs actuelles et réessayez.",
  "issuer.needsNumber": "Écrivez le numéro {name}. La loi de ce pays le veut sur chaque facture.",
  "issuer.needsTaxNumber":
    "Écrivez le {name}. Personne ne peut facturer cette taxe sans en avoir un.",
  "issuer.onlyHigher":
    "Le prochain numéro est {number}. Vous ne pouvez aller que plus haut, car des acheteurs ont ceux d'avant.",
  "issuer.otherRegion": "Ce {name} appartient à {region}, et l'adresse est à {place}.",
  "issuer.readingBack":
    "Pakshi ne peut pas lire les factures d'avant en ce moment, et ne sait donc pas quels numéros les acheteurs ont. Réessayez dans quelques minutes.",
  "issuer.zone": "Choisissez le fuseau horaire de l'entreprise.",
  "kind.credit_note": "Avoir",
  "kind.invoice": "Facture",
  "log.legalForm": "Forme juridique",
  "log.timeZone": "Fuseau horaire",
  "table.buyer": "Acheteur",
  "table.corrects": "Corrige",
  "table.currency": "Devise",
  "table.date": "Date",
  "table.issuer": "Émis par",
  "table.issuerNumber": "Numéro fiscal de l'émetteur",
  "table.kind": "Document",
  "table.net": "Hors taxe",
  "table.number": "Numéro",
  "table.place": "Lieu de la vente",
  "table.rate": "Taux",
  "table.taxNumber": "Numéro fiscal de l'acheteur",
  "table.total": "Total",
  "did.invoices.download": "A téléchargé {thing}",
  "did.invoices.remove_issuer": "A retiré {thing} des émetteurs de factures",
  "did.invoices.save_issuer": "A modifié {thing} comme émetteur de factures",
  find: "Factures",
  gone: "Ce document n'existe plus.",
  "issuer.address": "Écrivez l'adresse entière. La loi la demande sur chaque facture.",
  "issuer.country": "Choisissez le pays de cette entreprise.",
  "issuer.fromOne": "Les numéros commencent à 1.",
  "correct.none": "Il n'y a pas de facture à corriger.",
  "correct.awaiting":
    "Attendez la réponse de l'administration fiscale avant de corriger cette facture.",
  "correct.later":
    "D'autres factures attendent encore leur numéro. Réessayez quand elles seront émises.",
  "correct.wentBack": "Tout cet argent a été rendu, il ne reste donc rien à facturer.",
  "issuer.goodsUpTo":
    "Saisissez une limite supérieure à zéro pour les articles et choisissez une devise valide.",
  "issuer.gone": "Cet émetteur n'existe plus.",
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
  "job.keepAdvice": "Vérifiez les archives et le service PDF, puis réessayez.",
  "job.resume": "L'enregistrement de {number} n'a pas pu reprendre",
  "job.resumeAdvice": "Vérifiez la connexion à l'administration fiscale d'origine et réessayez.",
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
  "refused.title": {
    one: "L'administration fiscale a refusé {count} document",
    other: "L'administration fiscale a refusé {count} documents",
  },
  "refused.why":
    "L'acheteur ne peut pas l'ouvrir. Ouvrez le document pour lire la raison du refus.",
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
