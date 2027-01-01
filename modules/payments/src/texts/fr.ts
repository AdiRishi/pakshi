import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  week: "par semaine",
  month: "par mois",
  quarter: "tous les trois mois",
  year: "par an",
  named: "« {name} »",
  expired: "Ce lien de paiement a expiré",
  expiredWhy:
    "Demandez à la boutique de vérifier la disponibilité et de vous envoyer un nouveau lien de paiement.",
  onHold: "Ce paiement est en attente",
  onHoldWhy:
    "Veuillez patienter avant de payer. Vérifiez le statut plus tard ou contactez la boutique.",
  expectedStock: "Arrivée prévue le {day}. Quantité : {quantity}.",
  viewOrder: "Voir votre commande",
  orderTotal: "Total de la commande",
  orderPaid: "Montant payé",
  balanceLater: "Solde à payer plus tard",
  depositNow: "Acompte aujourd'hui",
  depositReceived: "Acompte reçu",
  balanceLeft: "Solde",
  balanceByEmail: "L'acheteur peut régler le solde avec le lien reçu par e-mail.",
  declinedOrder: "Votre paiement de {amount} a été refusé. Vous pouvez réessayer.",
  payDeposit: "Payer un acompte de {amount}",
  orderBalance: "Le solde de votre commande",
  checkingOrder: "Nous vérifions votre paiement",
  checkOrder: "Vérifier le statut",
  waitForBank: "Ne payez pas à nouveau. Nous attendons la confirmation de votre banque.",
  dueNow: "À payer maintenant",
  dueOn: "À payer le {day}",
  nothingNow: "Rien n'est débité aujourd'hui.",
  coveredUntil: "Le temps que vous n'avez pas utilisé couvre ceci jusqu'au {day}.",
  freeUntil: "C'est gratuit jusqu'au {day}.",
  less: "Moins le temps que vous n'avez pas utilisé",
  after:
    "Ensuite {amount} {every}, à partir du {day}, jusqu'à ce que vous l'arrêtiez. Vous pouvez l'arrêter à tout moment avec le lien de votre reçu.",
  afterByLink:
    "Ensuite {amount} {every}, à partir du {day}. Nous vous enverrons chaque fois un lien, et rien n'est débité sans vous.",
  mandateAsk: "Comment voulez-vous payer à chaque fois ?",
  mandate_card: "Par carte",
  mandate_upi: "Par UPI",
  mandate:
    "Votre banque vous demande d'autoriser ce site à prélever jusqu'à {amount} à la fois, pendant {years} ans au plus. Cette autorisation prend fin quand vous arrêtez l'abonnement.",
  once_week:
    "Ceci paie une semaine. Votre carte n'est pas gardée, et nous enverrons un lien par e-mail pour la semaine suivante.",
  once_week_for:
    "Ceci paie une semaine pour {name}. Votre carte n'est pas gardée, et {name} recevra un lien par e-mail pour la semaine suivante.",
  once_month:
    "Ceci paie un mois. Votre carte n'est pas gardée, et nous enverrons un lien par e-mail pour le mois suivant.",
  once_month_for:
    "Ceci paie un mois pour {name}. Votre carte n'est pas gardée, et {name} recevra un lien par e-mail pour le mois suivant.",
  once_quarter:
    "Ceci paie trois mois. Votre carte n'est pas gardée, et nous enverrons un lien par e-mail pour les trois mois suivants.",
  once_quarter_for:
    "Ceci paie trois mois pour {name}. Votre carte n'est pas gardée, et {name} recevra un lien par e-mail pour les trois mois suivants.",
  once_year:
    "Ceci paie un an. Votre carte n'est pas gardée, et nous enverrons un lien par e-mail pour l'année suivante.",
  once_year_for:
    "Ceci paie un an pour {name}. Votre carte n'est pas gardée, et {name} recevra un lien par e-mail pour l'année suivante.",
  goesTo: "Vous payez ceci pour quelqu'un d'autre. Cela va sur son compte.",
  goesTo_for: "Vous payez ceci pour {name}. Cela va sur son compte.",
  isYours: "Est-ce votre abonnement ? Connectez-vous pour garder votre carte.",
  stopsNow: "Ceci remplace « {plan} », qui s'arrête maintenant.",
  stopsOn: "Ceci remplace « {plan} », qui s'arrête le {day}.",
  stopsOthers:
    "Vous payez déjà pour tout ce que ceci contient, avec {plans}. Si vous continuez, ils s'arrêtent à la fin de ce que vous avez payé.",
  goesOn:
    "Vous continuez à payer « {plan} » : {amount} {every}, jusqu'à la dernière part. Cet achat ouvre déjà tout cela.",
  goesOnSee: "La voir ou l'arrêter",
  besideAsk: "Vous payez aussi pour {plans}. Que faut-il en faire ?",
  besideStop: "L'arrêter le {day}",
  besideKeep: "Garder les deux",
  besideMissing: "Choisissez l'une des deux réponses.",
  country: "Où êtes-vous ?",
  regionIn: "{region} ({country})",
  regionMissing: "Choisissez où vous êtes. Si vous êtes dans un autre pays, choisissez-le.",
  regionWhy: "Seulement si vous êtes dans ce pays. La taxe en dépend, et votre facture l'indique.",
  email: "Adresse e-mail",
  addEmail: "Ajoutez une adresse e-mail à votre compte avant de payer pour recevoir votre reçu.",
  emailHelp: "Pour votre reçu.",
  emailWrong: "Indiquez une adresse e-mail, comme asha@example.com.",
  pay: "Payer {amount}",
  agree: "Accepter et continuer",
  back: "Revenir sans payer",
  changed:
    "Les montants ont changé depuis que vous avez ouvert cette page. Vérifiez-les à nouveau.",
  tryLater: "La page de paiement est injoignable pour le moment. Réessayez dans quelques minutes.",
  gone: "Ce n'est plus disponible",
  goneWhy: "Quelqu'un d'autre a été plus rapide, ou c'est annulé. Rien n'a été débité.",
  goneBack: "Revenir au site",
  tooLate: "Vous êtes remboursé",
  tooLateWhy:
    "Vous avez payé, mais ce n'était plus disponible à l'arrivée de l'argent. Tout vous est rendu, et vous recevrez un e-mail à ce sujet.",
  ownerCannotSignIn:
    "Pour payer, il faut vous connecter, et ce n'est pas encore possible. Demandez à {site} d'ajouter votre adresse e-mail et de vous inviter.",
  closed: "Ce paiement a été annulé",
  closedWhy: "Il n'y a plus rien à payer ici.",
  missing: "Ce paiement n'existe pas",
  missingWhy: "Vérifiez que l'adresse est complète, ou recommencez sur le site.",
  owned: "Vous l'avez déjà",
  ownedWhy:
    "Ceci vous appartient pour de bon, il n'y a donc rien à payer. Vous payez encore pour {plans}. Voulez-vous l'arrêter ?",
  ownedStop: "L'arrêter le {day}",
  ownedKeep: "Le garder",
  byParts: "Vous le payez déjà en plusieurs fois",
  byPartsWhy:
    "{plan} correspond à cet achat, il n'y a donc rien d'autre à acheter. Une fois tous les paiements faits, il est à vous pour de bon.",
  inPartsByThem: "Ceci est déjà payé en plusieurs fois",
  inPartsByThemWhy: "Personne n'a rien à payer ici.",
  byPartsSee: "Voir mes paiements",
  other: "Ceci appartient à un autre compte",
  otherWhy: "Connectez-vous avec le compte pour lequel il a été créé.",
  signIn: "Se connecter",
  leaving: "Vers le paiement",
  leavingWhy: "La page de paiement devrait s'ouvrir d'elle-même.",
  open: "Ouvrir la page de paiement",
  embedded: "Votre paiement",
  havePaid: "J'ai payé",
  waiting: "Un instant",
  waitingWhy: "Nous attendons la réponse de votre banque. Vous pouvez laisser cette page ouverte.",
  waitingLong:
    "Cela prend plus de temps que d'habitude. Nous vous écrirons dès que nous le saurons, vous pouvez donc fermer cette page.",
  arrived: "Nous avons votre paiement",
  arrivedWhy:
    "Votre argent est arrivé, et nous sommes en train de l'enregistrer. Vous n'avez rien à faire, alors ne payez pas une deuxième fois.",
  orderPaidWhy:
    "Cette commande est payée. Le lien vers la commande est dans l'e-mail envoyé à l'acheteur.",
  onItsWay: "Votre paiement est en route",
  onItsWayWhy: "Votre banque a besoin d'un peu de temps. Nous vous écrirons quand il sera arrivé.",
  plan: "Votre abonnement",
  plans: "Abonnements",
  price: "{amount} {every}.",
  lasts: "Il est payé jusqu'au {day}.",
  starts: "Il commence le {day}.",
  paused: "Rien n'est débité pour le moment.",
  renews: "{amount} seront débités le {day} avec {card}.",
  waitsForProvider:
    "Le prochain paiement de {amount} est dû le {day}. Nous ne pouvons pas joindre le prestataire de paiement en ce moment, et rien n'est débité d'ici là.",
  triesAgain: "Nous réessaierons {card} dans les prochains jours.",
  renewsByLink: "Le prochain paiement de {amount} est dû le {day}. Nous vous enverrons un lien.",
  off: "Il se termine le {day}. Rien d'autre ne sera débité.",
  failed: "Le dernier paiement n'a pas fonctionné.",
  mayBePaid:
    "Le prochain paiement est peut-être déjà passé. Nous attendons la réponse de la banque et vous écrirons dès que nous le saurons. Vous n'avez rien à payer d'ici là.",
  payNow: "Payer {amount} maintenant",
  over: "Il est terminé.",
  stop: "Arrêter l'abonnement",
  stopWhy: "Si vous l'arrêtez, vous gardez tout jusqu'au {day}, et rien d'autre n'est débité.",
  stopWhyPaused:
    "Si vous l'arrêtez, rien d'autre n'est débité. Il vous reste le temps que vous avez payé, du {from} au {day}.",
  keep: "Le garder finalement",
  enrolling: "Le prestataire de paiement doit encore confirmer le renouvellement automatique.",
  stopping: "Le prestataire de paiement doit encore confirmer l'annulation.",
  stopAsked:
    "Il n'est pas renouvelé et se termine le {day}. Nous attendons la confirmation du prestataire de paiement. Si un paiement passe quand même, il vous est rendu.",
  held: "Le renouvellement automatique est suspendu. Seul l'acheteur peut autoriser de nouveaux débits.",
  heldLink:
    "Nous pouvons vous envoyer un lien pour le prochain paiement le {day}. Rien n'est débité si vous n'y payez pas.",
  askForLink: "M'envoyer le lien",
  linkAsked: "Nous vous enverrons le lien pour le prochain paiement.",
  authorize: "Autoriser le renouvellement automatique à {amount} {every}",
  card: "Utiliser une autre carte",
  cardOnce: "Payer autrement la prochaine fois",
  cardOnceWhy:
    "Nous vous enverrons un lien pour le prochain paiement, et vous y choisirez comment payer.",
  cardSaved: "Votre carte est changée.",
  onBreak: "En pause jusqu'au {day}. Rien n'est débité d'ici là.",
  stopped: "Il ne sera pas renouvelé.",
  kept: "Il continue comme avant.",
  payments: "Paiements",
  none: "Il n'y a pas encore de paiements.",
  refundPending: "Remboursement de {amount} en attente",
  refunded: "{amount} remboursés",
  processing: "en route",
  manage: "Le modifier ou l'arrêter",
  "mail.receipt": "Votre reçu : {title}",
  "mail.paid": "Nous avons reçu {amount} pour « {title} » le {day}.",
  "mail.nothing": "« {title} » est à vous. Il n'y avait rien à payer aujourd'hui.",
  "mail.credit": "Le temps que vous n'aviez pas utilisé a réduit le prix de {amount}.",
  "mail.tax": "Le montant comprend {percent} % de {tax}.",
  "mail.invoice": "Ouvrir la facture {number}",
  "mail.creditNote": "Ouvrir l'avoir {number}",
  "mail.held":
    "C'est payé jusqu'au {day}. Le renouvellement automatique est suspendu jusqu'à votre nouvelle autorisation.",
  "mail.renews": "C'est payé jusqu'au {day}. Ensuite, nous débitons {amount} {every}.",
  "mail.renewsByLink":
    "C'est payé jusqu'au {day}. Avant cela, nous vous enverrons un lien pour payer les {amount} suivants.",
  "mail.lateInvoice": "Facture {number} pour {title}",
  "mail.lateInvoiceHeading": "Votre facture",
  "mail.lateInvoiceWhy":
    "Voici la facture pour « {title} ». Elle arrive après votre reçu, car elle a dû attendre que nos comptes soient prêts.",
  "mail.lateCredit": "Avoir {number} pour {title}",
  "mail.lateCreditHeading": "Votre avoir",
  "mail.lateCreditWhy": "Votre avoir pour « {title} » est maintenant disponible.",
  "mail.receiptHeading": "Nous avons reçu votre paiement",
  "mail.freeHeading": "C'est à vous",
  "mail.total": "Vous avez payé",
  "mail.due": "À payer",
  "mail.goesBack": "Montant remboursé",
  "mail.takenBack": "Votre banque a repris",
  "mail.manage": "Voir ou arrêter l'abonnement",
  "mail.startsHeading": "Cela commence le {day}",
  "mail.backHeading": "Votre remboursement est en route",
  "mail.disputedHeading": "Votre banque a repris l'argent",
  "mail.failedHeading": "Votre paiement n'a pas fonctionné",
  "mail.failedLink": "Payer maintenant ou utiliser une autre carte",
  "mail.toPayHeading": "C'est le moment de payer",
  "mail.payHere": "Payer maintenant",
  "mail.stoppedHeading": "Vous avez arrêté l'abonnement",
  "mail.stoppedKeep": "Vous avez changé d'avis ? Garder l'abonnement",
  "mail.overHeading": "C'est terminé",
  "mail.starts": "« {title} » commence plus tard",
  "mail.startsWhy":
    "Rien n'a été débité aujourd'hui. Cela commence le {day}, et le premier paiement de {amount} est dû à cette date.",
  "mail.back": "Votre remboursement : {title}",
  "mail.backWhy":
    "Nous vous rendons {amount} pour « {title} ». L'argent retourne sur la carte ou le compte avec lequel vous avez payé. Les banques ont besoin de dix jours au plus.",
  "mail.disputed": "Votre banque a repris l'argent : {title}",
  "mail.disputedWhy":
    "Votre banque a repris {amount} pour « {title} », car ce paiement a été contesté. L'argent vient de votre banque, nous ne vous le renvoyons donc pas.",
  "mail.late":
    "Nous avons reçu {amount} pour « {title} », mais ce n'était plus disponible à l'arrivée de l'argent. Tout vous est rendu, sur la carte ou le compte avec lequel vous avez payé. Les banques ont besoin de dix jours au plus.",
  "mail.failed": "Votre paiement n'a pas fonctionné : {title}",
  "mail.failedWhy": "Votre banque n'a pas payé {amount} pour « {title} ». Rien n'a été débité.",
  "mail.failedPlan":
    "Nous réessaierons dans les prochains jours. Sans paiement, cela se termine le {day}.",
  "mail.providerRetry":
    "Votre prestataire de paiement réessaiera de débiter votre carte dans les prochains jours.",
  "mail.failedSale":
    "Ce que nous gardions pour vous est de nouveau libre. Vous pouvez recommencer sur notre site.",
  "mail.chargeSoon": "Bientôt : {amount} pour {title}",
  "mail.chargeSoonHeading": "Un paiement arrive",
  "mail.chargeSoonWhy":
    "Le {day}, nous débiterons {amount} pour « {title} ». Vous n'avez rien à faire.",
  "mail.chargeSoonCard":
    "Le paiement se fera avec {card}. Si vous ne voulez pas continuer, arrêtez l'abonnement avant ce jour.",
  "mail.toPay": "C'est le moment de payer : {title}",
  "mail.toPayWhy":
    "Le prochain paiement de {amount} pour « {title} » est dû le {day}. Rien n'est débité sans votre accord.",
  "mail.toPayEnds": "Sans paiement, cela se termine le {day}.",
  "mail.break": "En pause : {title}",
  "mail.breakHeading": "C'est en pause",
  "mail.breakWhy":
    "« {title} » est en pause jusqu'au {day}. Le temps que vous avez payé ne court pas pendant la pause.",
  "mail.breakNext": "Le prochain paiement de {amount} est le {day}.",
  "mail.stopped": "Vous avez arrêté « {title} »",
  "mail.stoppedWhy": "Cela dure jusqu'au {day}, et rien d'autre ne sera débité.",
  "mail.over": "« {title} » est terminé",
  "mail.overWhy":
    "Nous n'avons pas pu encaisser le dernier paiement, c'est donc terminé. Vous ne devez rien.",
  name: "Votre nom",
  nameWhy: "Il figure sur votre facture.",
  nameMissing: "Indiquez votre nom.",
  withhold: "Je préfère ne pas donner mon adresse",
  withholdWhy: "Votre facture ne portera alors que votre nom et votre pays.",
  payBy: "Merci de payer au plus tard le {day}.",
  orderEnds: "Après cette date, nous annulons la commande.",
  "mail.billDue": "Encore à payer : {title}",
  "mail.billDueHeading": "Ce n'est pas encore payé",
  "mail.billDueWhy":
    "C'est aujourd'hui le dernier jour pour payer {amount} pour « {title} ». Si vous avez déjà payé, ignorez cet e-mail.",
  "mail.corrected": "Une nouvelle facture : {number}",
  "mail.correctedHeading": "Nous avons corrigé votre facture",
  "mail.correctedWhy":
    "La facture pour « {title} » n'était pas juste. {number} la remplace. Vous n'avez rien à payer, et rien n'est remboursé.",
  "mail.bill": "À payer : {title}",
  "mail.billHeading": "Un paiement vous attend",
  "mail.billWhy": "Merci de payer {amount} pour « {title} ».",
  "mail.mistaken": "Nous avons fait une erreur : {title}",
  "mail.mistakenHeading": "Ce n'est pas encore payé",
  "mail.mistakenWhy":
    "Nous vous avions écrit que nous avions reçu {amount} pour « {title} ». C'était une erreur de notre part, et cet argent n'est jamais arrivé.",
  "mail.mistakenOver": "C'est donc annulé, et vous ne devez rien.",
  "mail.backByHandWhy":
    "Nous vous rendons {amount} pour « {title} ». Vous n'aviez pas payé en ligne, l'argent vient donc de nous et non d'une banque.",
  tooOften:
    "Vous avez ouvert la page de paiement de nombreuses fois sans payer, elle reste donc fermée quelques jours. Rien n'a été débité. Écrivez-nous si vous voulez payer maintenant.",
  inParts:
    "Cela fait {times} paiements en tout. Après le dernier, plus rien n'est débité et l'achat est à vous.",
  partsPaid: "{paid} paiements sur {times} sont faits.",
  allPaid: "Les {times} paiements sont faits. Plus rien n'est débité et l'achat est à vous.",
  "mail.part": "C'était le paiement {paid} sur {times}.",
  "mail.lastPart":
    "C'était le dernier de {times} paiements. Plus rien n'est débité et l'achat est à vous.",
});
