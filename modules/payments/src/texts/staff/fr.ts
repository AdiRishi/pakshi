import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "opens.payments": "Paiements",
  "did.money.export": "A téléchargé les paiements d'une période",
  "did.money.pause": "A mis {thing} en pause",
  "did.money.go_on": "A mis fin à la pause de {thing}",
  "did.money.correct_invoice": "A corrigé la facture de {thing}",
  "did.money.refund": "A remboursé {thing}",
  "did.money.give_back":
    "A remboursé de l'argent pour {thing} que Pakshi n'avait pas pu enregistrer",
  "did.money.refund_again": "A relancé un remboursement de {thing}",
  "did.money.refund_is_done": "A marqué un remboursement de {thing} comme fait à la main",
  "did.money.refund_was_marked": "A identifié le remboursement de {thing}",
  "did.money.solved": "A marqué un problème de {thing} comme réglé",
  "did.money.stop": "A arrêté {thing}",
  "did.payments.cancel": "A arrêté {thing}",
  "did.payments.refund": "A remboursé {thing}",
  "did.payments.start": "A demandé un paiement, {thing}",
  "find.payments": "Paiements",
  "home.alerts": "Paiements à vérifier",
  "log.failed": "Remboursement échoué",
  "log.isOver": "Terminé",
  "log.onItsWay": "Remboursement en cours",
  "log.refunded": "Remboursé",
  "log.renews": "Se renouvelle",
  "unusable.paid_already": "c'était déjà payé",
  "unusable.cancelled": "c'était annulé entre-temps",
  "unusable.terms_changed": "le prix ou l'offre avait changé entre-temps",
  "unusable.owned": "cette personne l'a déjà pour toujours",
  "unusable.same_plan": "cette personne a déjà cet abonnement",
  "unusable.other_plan": "un autre abonnement pour la même chose avait commencé entre-temps",
  "unusable.older_plan_changed": "l'abonnement à remplacer avait changé entre-temps",
  "unusable.plan_over": "l'abonnement était terminé",
  "unusable.place_gone": "la place n'était plus libre",
  "unusable.sold_out": "un article de la commande était épuisé",
  "unusable.undeliverable": "ce n'est plus disponible",
  arrivedBut: "L'argent est arrivé, mais {why}.",
  "reason.nobody_paid": "Personne n'a payé.",
  "reason.not_needed": "Ce n'était plus nécessaire.",
  "reason.declined": "La banque n'a pas payé.",
  "reason.needs_buyer": "La banque veut l'accord de l'acheteur.",
  "reason.agreement_over": "La carte n'est plus utilisable.",
  "reason.refund_returned": "La banque de l'acheteur l'a renvoyé.",
  "reason.refused": "Le prestataire de paiement a refusé.",
  "ended.refunded": "Terminé, car l'argent a été remboursé.",
  "ended.not_renewed": "Terminé comme prévu.",
  "ended.payment_failed": "Terminé, car le paiement suivant n'est jamais arrivé.",
  "ended.removed": "Terminé.",
  "decided.won":
    "La banque vous a donné raison, et vous avez de nouveau {amount}. Le fichier du comptable l'indique au jour de cette décision.",
  "decided.lost": "La banque a donné raison à l'acheteur, qui garde {amount}.",
  "cause.site": "Le site l'a demandé.",
  "cause.staff": "Demandé par {name} dans Studio.",
  "cause.dispute": "L'acheteur a réclamé {amount} à sa banque, et la banque a repris l'argent.",
  "cause.dashboard": "Quelqu'un a remboursé {amount} chez {provider}.",
  "cause.forgotten":
    "Pakshi a remboursé {amount} avec {provider}, et la sauvegarde remise en place depuis ne dit pas pourquoi.",
  "note.started": "Quelqu'un veut payer « {title} ».",
  "note.on_its_way": "L'argent est en route depuis la banque.",
  "note.arrived": "L'argent est arrivé.",
  "note.invoice_corrected": "{name} a corrigé la facture, qui est maintenant {number} : {reason}",
  "note.warned": "Pakshi a mis en file d'attente un rappel du prochain paiement.",
  "note.nothing_to_pay": "Il n'y avait rien à payer.",
  "note.allGoesBack": "Tout est remboursé.",
  "note.cancelled_unpaid": "Annulé avant d'être payé.",
  "note.found":
    "Selon {provider}, ceci est payé, et Pakshi l'ignorait. Cela date peut-être d'avant le retour d'une sauvegarde.",
  "note.going_back": "Remboursement de {amount}.",
  "note.went_back": "{amount} ont été remboursés.",
  "note.given_by_hand": "Remboursé à la main par {staff}.",
  "note.counted":
    "Pakshi devait encore rembourser {amount} de cette somme, et ne l'enverra donc pas une seconde fois.",
  "note.owed_again":
    "L'acheteur doit encore récupérer {amount} de cette somme. Pakshi les envoie maintenant.",
  "note.left_as_it_is": "{staff} n'a rien changé.",
  "note.cancelled": "Annulé.",
  "note.starts_later": "Un abonnement qui commence plus tard a été choisi.",
  "note.took_over": "Il a pris la place de l'ancien abonnement.",
  "note.charged": "Pakshi a demandé l'argent à la banque : {card}.",
  "note.link_sent":
    "Pakshi a mis en file d'attente un rappel avec un lien pour payer la période suivante.",
  "note.card_changed": "L'acheteur a changé de carte : {card}.",
  "note.card_forgotten": "L'acheteur veut utiliser une autre carte pour le prochain paiement.",
  "note.link_asked": "L'acheteur a demandé un lien pour payer la prochaine période.",
  "note.needs_buyer":
    "L'acheteur a payé quelque chose que Pakshi ne connaît pas. Il validera donc lui-même le prochain paiement.",
  "note.paused":
    "De l'argent payé pour ceci a été repris. L'abonnement continue, et rien n'est débité avant votre décision.",
  "note.stopped_by_buyer": "L'acheteur l'a arrêté. Il ne sera pas renouvelé.",
  "note.stopped_by_site": "Le site l'a arrêté. Il ne sera pas renouvelé.",
  "note.ended_by_staff": "{staff} y a mis fin dans Studio.",
  "note.stopped_by_staff": "{staff} l'a arrêté dans Studio. Il ne sera pas renouvelé.",
  "note.taking_a_break": "{staff} l'a mis en pause jusqu'au {day}.",
  "note.goes_on": "La pause est finie, et l'abonnement continue.",
  "note.goes_on_by_staff": "{staff} a mis fin à la pause.",
  "note.kept": "Finalement, l'acheteur le garde. Il sera renouvelé.",
  "alert.unreadable":
    "Pakshi n'arrive pas à lire ceci. Vérifiez chez votre prestataire si quelque chose reste ouvert.",
  "alert.beyond":
    "C'est plus que ce qui restait de ce paiement. L'acheteur en a donc peut-être reçu une partie deux fois.",
  "alert.canObject": "Vous pouvez contester chez votre prestataire de paiement.",
  "alert.decide":
    "L'achat n'est pas annulé. Décidez de l'annuler, de rembourser le reste ou de ne rien changer.",
  "alert.pauses": "L'abonnement attend votre décision. D'ici là, il continue et rien n'est débité.",
  "alert.won_back":
    "La banque vous a donné raison, et vous avez de nouveau {amount}. L'achat a été annulé entre-temps. Décidez de rembourser cette somme ou de la garder.",
  "alert.unknown_money":
    "{who} a payé {amount} avec {provider}, et Pakshi ne sait pas pourquoi. Cela peut arriver après le retour d'une sauvegarde.",
  "alert.lost_sale":
    "{buyer} a payé {amount} avec {provider}. La facture {number} le montre, mais les données sont revenues à un moment avant cette vente, et Pakshi ne la connaît plus.",
  "alert.backAlready": "{amount} ont déjà été remboursés.",
  "alert.disputed":
    "L'acheteur a demandé à sa banque de le lui rendre. Ne remboursez rien avant la décision de la banque.",
  "alert.currencyMismatch":
    "{provider} a signalé un remboursement dans une autre devise. Vérifiez la référence {reference} chez ce prestataire. Attendez la confirmation avant de rembourser. Pakshi vérifiera à nouveau.",
  "alert.settleUnknown":
    "Cherchez {reference} chez {provider}. Remboursez-y ensuite l'argent, ou donnez ce qui a été payé.",
  "alert.settleRest":
    "Cherchez {reference} chez {provider}. Remboursez-y ensuite le reste, ou donnez ce qui a été payé.",
  somebody: "Quelqu'un",
  "alert.refund_failed": "Le remboursement de {amount} a échoué.",
  "alert.retry.automatic": "Pakshi réessaie.",
  "alert.retry.staff":
    "Vérifiez le motif du refus avant de réessayer. Si vous avez remboursé autrement, indiquez-le sur la page du paiement.",
  "alert.retry.by_hand":
    "Remboursez autrement, par exemple par virement, puis indiquez-le sur la page du paiement.",
  "alert.refund_unseen":
    "De l'argent doit revenir à l'acheteur, et quelqu'un doit s'en occuper. Ceux qui voient l'argent le trouvent sous Paiements.",
  "alert.refund_match":
    "{provider} a remboursé {amount} sous la référence {taken}. Vérifiez le relevé bancaire. Est-ce le remboursement demandé le {moment} ou un remboursement distinct ?",
  "alert.refund_restored":
    "Pakshi ne peut pas confirmer si les {amount} ont été remboursés depuis la sauvegarde. Vérifiez les opérations chez le prestataire de paiement et sur le relevé bancaire avant tout remboursement. Ne marquez le remboursement comme effectué qu'après avoir vérifié le transfert.",
  "alert.refund_disconnected":
    "Reconnectez le compte {provider} d’origine pour vérifier le remboursement de {amount}. Attendez la confirmation avant de renvoyer de l’argent.",
  "alert.refund_unclear":
    "{amount} doivent être remboursés, et Pakshi ne sait pas si c'est fait. Il continue de vérifier.",
  "alert.refund_short":
    "{provider} a remboursé {gave}, et Pakshi avait demandé {asked}. Vérifiez là-bas si les {missing} restants sont remboursés. Indiquez-le ensuite sur la page du paiement, ou réessayez.",
  "alert.refund_over":
    "{provider} a remboursé {gave}, alors qu'il ne restait que {asked} à rembourser. Comparez les remboursements de ce paiement chez {provider}.",
  "alert.refund_slow":
    "Le remboursement de {amount} est en route depuis le {day}. {provider} attend peut-être de l'argent sur votre compte. Vérifiez votre solde là-bas.",
  "alert.cantSend": "Pakshi ne peut pas rembourser avec {provider}.",
  "alert.olderAccount": "Ceci a été payé sur votre ancien compte chez {provider}.",
  "alert.byHand":
    "Connectez-vous-y et remboursez {amount}. Indiquez-le ensuite sur la page du paiement.",
  "alert.schedule_mismatch":
    "L'acheteur a accepté de payer {asked}. {provider} a encaissé {has} sous la référence {reference}. Ce paiement n'a pas renouvelé l'abonnement.",
  "alert.wrong_period":
    "La facture couvre la période du {starts} au {ends}. La période convenue va du {from} au {until}.",
  "alert.accessUntil": "La date limite d'accès est le {moment}.",
  "alert.billing.active":
    "{provider} continue de facturer l'acheteur. Vérifiez la facture avant de fermer cette alerte.",
  "alert.billing.stopped": "{provider} a cessé de facturer l'acheteur.",
  "alert.schedule_unclear":
    "Pakshi ne sait pas encore où en est ce renouvellement. Il continue de vérifier auprès du prestataire, et ce message reste ici tant que ce n'est pas clair. Si cela dure, consultez l'abonnement chez le prestataire.",
  "alert.schedule_refused":
    "Le prestataire a refusé le renouvellement automatique. L'accès reste ouvert pendant la période payée.",
  "alert.payment_unclear":
    "Pakshi n'arrive pas à savoir si ceci est payé. Il continue de vérifier.",
  "alert.uncounted":
    "{amount} est arrivé pour ceci, et Pakshi n'a pas pu l'enregistrer. La faute est de notre côté. Pakshi réessaie toutes les quelques heures. Si l'acheteur ne peut pas attendre, remboursez-le.",
  "alert.wrong_amount":
    "{provider} a reçu {has} le {moment} sous la référence {reference}. Pakshi avait demandé {asked}. Rien n'a donc été livré. Remboursez {has} chez {provider}.",
  "alert.other_account":
    "Ceci a été ouvert avec le compte {before}, et vos clés sont maintenant celles de {now}.",
  "alert.keysChanged": "Ceci a été ouvert avec un autre compte, et vos clés ont changé depuis.",
  "alert.setOldKeys": "Remettez les anciennes clés jusqu'à la fin de ce paiement.",
  "alert.page_refused":
    "{provider} a refusé d'ouvrir sa page de paiement, donc ceci n'a pas pu être payé.",
  "alert.keys_refused":
    "Pakshi ne peut pas travailler avec {provider} en ce moment, donc personne ne peut payer.",
  "alert.buyer_unknown":
    "Une sauvegarde a été remise en place, et Pakshi ne sait plus qui a acheté ceci. Cette personne n'a donc pas reçu de reçu. Cherchez {reference} chez {provider} pour savoir qui c'était.",
  "alert.account_unknown":
    "Une sauvegarde a été remise en place, et Pakshi ne sait plus quel compte a acheté ceci. {email} a payé, et ce n'est pas dans son compte. Remboursez, ou refaites-le pour cette personne. C'est {reference} chez {provider}.",
  "alert.plan_of_nobody":
    "L'abonnement s'arrête à la fin de ce qui est payé, et plus rien n'est débité.",
  "alert.compare_by_hand":
    "Une sauvegarde a été remise en place, et {provider} ne peut pas dire ce qui a été payé depuis le {day}. Comparez sa liste avec celle d'ici.",
  payments: "Paiements",
  "job.document": "Un acheteur n'a pas reçu une facture ou un avoir",
  "job.documentAdvice": "Vérifiez qui émet les factures dans les Réglages, puis réessayez.",
  "job.unfinished": "Un paiement n'est pas terminé",
  "job.advice":
    "Rien n'est perdu. Si cela reste ici, vérifiez les clés du prestataire de paiement.",
  gone: "Cela n'existe plus.",
  "refund.counted": "Cet argent est enregistré maintenant. Regardez le paiement à nouveau.",
  "refund.done": "Cet argent est déjà remboursé.",
  "refund.tooMuch": "C'est plus que ce qui reste.",
  "refund.askingFirst":
    "Une sauvegarde a été remise en place, et Pakshi demande encore à {provider} ce qui a été remboursé depuis. Réessayez dans quelques minutes.",
  "refund.doneBefore":
    "Les instructions du premier remboursement étaient différentes. Fermez cette fenêtre pour vérifier le paiement.",
  "refund.checkTransfer":
    "Vérifiez le remboursement initial auprès du prestataire avant de modifier l’achat. Le transfert est peut-être en cours.",
  "refund.partialEvidence":
    "Le prestataire a confirmé une partie du remboursement. Vérifiez les autres transferts avant de réessayer.",
  "refund.missingTerms":
    "Le prestataire a confirmé un transfert, mais les instructions de remboursement sont introuvables. Vérifiez le paiement avant de prendre une autre décision.",
  "refund.wentBack": "{amount} a déjà été remboursé. Regardez ce qui reste avant de continuer.",
  "record.test":
    "Vous ne pouvez pas enregistrer un paiement réel pour une commande avec un paiement de test. Vérifiez la commande et ses échanges.",
  "record.held": "Réglez le litige sur cette commande avant de recevoir un autre paiement.",
  "refund.splitOrder":
    "Ce paiement fait partie d’une commande. Annulez la commande entière dans Commandes.",
  "refund.changed":
    "Quelque chose a changé entre-temps, par exemple un collègue a déjà remboursé. Vérifiez à nouveau les montants.",
  "export.date": "Date",
  "export.kind": "Type",
  "export.amount": "Montant",
  "export.currency": "Devise",
  "export.title": "Titre",
  "export.name": "Nom",
  "export.email": "E-mail",
  "export.provider": "Prestataire",
  "export.reference": "Référence du prestataire",
  "export.id": "Paiement",
  "export.fee": "Frais",
  "export.received": "Arrivé à la banque",
  "export.receivedCurrency": "Devise de la banque",
  "export.payout": "Virement",
  "export.paidOut": "Viré le",
  "export.notInBooks": "Absent des comptes : {what}",
  "export.sum": "Total de ce virement",
  "export.sentBack": "La banque a renvoyé ce virement",
  "alert.not_compared":
    "Une erreur s'est produite dans Pakshi en comparant ce paiement avec {provider}. Pakshi réessaie, et tous les autres sont comparés. Vérifiez chez {provider} si de l'argent a été rendu ou si l'acheteur conteste.",
  "alert.payouts_unread":
    "Pakshi ne peut pas lire ce que {provider} a viré depuis le {day}, et cela manque dans le fichier pour la comptabilité. Vérifiez dans les réglages que la clé de {provider} peut lire les virements. Pakshi continue d'essayer.",
  "alert.payout_failed":
    "La banque a renvoyé {amount} à {provider}, donc l'argent n'est pas sur votre compte. C'était {reference}, versé le {day}.",
  "alert.payout_never":
    "{provider} n'a pas pu verser {amount} sur votre compte bancaire. C'était {reference}, prévu le {day}.",
  "alert.payout_seen": "{staff} l'avait trouvé sur le relevé bancaire : regardez-le de nouveau.",
  "alert.payout_retry":
    "Vérifiez le compte bancaire sur lequel {provider} verse l'argent. Il reste dans votre solde là-bas jusqu'au prochain virement.",
  "alert.payout_missing":
    "{staff} n'a pas trouvé {amount} sur le relevé bancaire. {provider} l'a versé le {day}. Demandez-y ce qu'est devenu {reference}.",
  "payout.failed":
    "Selon {provider}, la banque a renvoyé ce virement. Il ne peut donc pas être arrivé.",
  "did.money.check_payout": "A comparé {thing} avec le relevé bancaire",
  "log.inBank": "Sur le relevé bancaire",
  "log.payout": "le virement {reference} de {provider}",
  "kind.payout": "virement",
  "kind.payoutBack": "virement renvoyé",
  "kind.payment": "paiement",
  "kind.refund": "remboursement",
  "kind.other": "autre",
  "kind.dispute": "litige",
  "pretend.title": "Faire semblant de payer",
  "pretend.lead": "Ce paiement est simulé. Aucun montant ne sera débité.",
  "pretend.pay": "Payer",
  "pretend.slow": "Payer, et l'argent met 3 jours",
  "pretend.bounce": "Payer, et la banque refuse après 3 jours",
  "pretend.leave": "Revenir sans payer",
  "pretend.over": "Cette page est fermée.",
  "note.same_transfer":
    "{staff} a confirmé que la référence {taken} correspond au remboursement initial.",
  "note.separate_transfer":
    "{staff} a confirmé que la référence {taken} correspond à un remboursement distinct.",
  "note.was_marked":
    "Selon {staff}, les {amount} de {provider} étaient pour le remboursement déjà marqué comme fait. L'acheteur doit encore récupérer les autres {amount}.",
  "alert.whichHeld":
    "{provider} a remboursé {amount} sous la référence {taken}. Était-ce pour la demande initiale du {earlier}, en attente depuis la restauration, ou pour la nouvelle demande du {newer} ?",
  "alert.which_refund":
    "Quelqu'un a remboursé {amount} chez {provider}, et deux remboursements de ce paiement ont ce montant.",
  "alert.markedOne": "L'un date du {moment}, et il était déjà marqué comme fait.",
  "alert.owedOne": "L'autre date du {moment}.",
  "alert.whichOne":
    "Lequel des deux a été fait chez {provider} ? Si c'est celui qui était marqué, l'acheteur doit encore recevoir l'autre.",
  "refund.answered": "Quelqu'un a déjà répondu.",
  "email.once": "Paiement unique",
  "email.order": "Commande",
  "email.renewal": "Renouvellement",
  "email.instalment": "Paiement en plusieurs fois",
  "email.invoice": "Paiement avec facture",
  "email.paid": "Reçu",
  "email.paidWhen": "Quand un paiement arrive, aussi à chaque renouvellement d'un abonnement.",
  "email.late_invoice": "Facture qui arrive plus tard",
  "email.late_invoiceWhen": "Quand une facture a dû attendre et que le reçu est parti sans elle.",
  "email.late_credit": "Avoir qui arrive plus tard",
  "email.late_creditWhen":
    "Quand un avoir est disponible après l'envoi de l'e-mail de remboursement ou de correction.",
  "value.number": "Numéro du document",
  "email.free": "Reçu pour quelque chose de gratuit",
  "email.freeWhen": "Quand un abonnement commence sans rien coûter au début.",
  "email.starts_later": "Un abonnement commence plus tard",
  "email.starts_laterWhen":
    "Quand quelqu'un achète un abonnement qui commence après celui qu'il a déjà.",
  "email.back": "Remboursement",
  "email.backWhen": "Quand vous remboursez un paiement.",
  "email.disputed": "La banque a repris l'argent",
  "email.disputedWhen": "Quand la banque d'un acheteur reprend un paiement.",
  "email.late": "Payé trop tard, tout est rendu",
  "email.lateWhen":
    "Quand l'argent arrive pour quelque chose qui n'est plus disponible. Tout est rendu.",
  "email.failed": "Un paiement n'a pas fonctionné",
  "email.failedWhen": "Quand la banque refuse un paiement, par exemple pour un renouvellement.",
  "email.chargeSoon": "Un débit arrive",
  "email.chargeSoonWhen":
    "Avant de débiter une carte pour une nouvelle année, après une période gratuite ou moins chère, ou après une longue pause.",
  "email.to_pay": "C'est le moment de payer",
  "email.to_payWhen": "Quand un renouvellement est dû et que l'acheteur doit l'approuver.",
  "email.break": "Un abonnement est en pause",
  "email.breakWhen": "Quand l'équipe met un abonnement en pause jusqu'à un jour donné.",
  "email.stopped": "Un abonnement a été arrêté",
  "email.stoppedWhen": "Quand quelqu'un arrête son abonnement.",
  "email.over": "Un abonnement est terminé",
  "email.overWhen": "Quand un abonnement se termine faute de paiement.",
  "value.title": "Ce qui a été acheté",
  "value.amount": "Montant",
  "value.paidOn": "Jour du paiement",
  "value.startsOn": "Jour du début",
  "value.dueOn": "Jour de l'échéance",
  "value.goesOn": "Jour de la reprise",
  "value.endsOn": "Dernier jour",
  "did.money.ask": "A rédigé une demande de paiement, {thing}",
  "did.money.take_bill_back": "A retiré la demande de paiement {thing}",
  "did.money.record": "A noté que {thing} est payé",
  "did.money.was_a_mistake": "A annulé le paiement de {thing}, noté par erreur",
  "cause.mistake": "{name} dit que cela a été noté par erreur : {reason}",
  "note.at_the_door": "C'est payé en espèces à la livraison.",
  "note.recorded_cash": "{staff} a noté que c'est payé en espèces.",
  "note.recorded_transfer": "{staff} a noté que c'est payé par virement.",
  "note.recorded_other": "{staff} a noté que c'est payé.",
  "alert.takenByHand":
    "Cela n'a pas été payé en ligne : rendez {amount} vous-même. Indiquez ensuite sur le paiement que c'est fait.",
  "way.cash": "Espèces",
  "way.transfer": "Virement",
  "way.other": "Autre moyen",
  "record.no_name": "Écrivez le nom de l'acheteur.",
  "record.no_place":
    "Choisissez où se trouve l'acheteur, ou indiquez qu'il garde son adresse pour lui.",
  "invoice.none": "Ce paiement n'a pas de facture.",
  "invoice.business":
    "Pour corriger une facture d’entreprise, indiquez les coordonnées de facturation de l’entreprise.",
  "invoice.same": "Rien n'a changé. Indiquez ce qui est juste.",
  "invoice.place":
    "Cette adresse n'est pas complète. Si vous ne la connaissez pas, dites-le, et choisissez seulement le pays et la région.",
  "due.day": "Choisissez aujourd'hui ou un jour plus tard, dans un an au plus.",
  "pause.day": "Choisissez un jour après aujourd'hui, dans un an au plus.",
  "pause.cannot":
    "Il ne peut pas être mis en pause maintenant. Il doit être payé, se renouveler, et n'attendre ni paiement ni décision.",
  "pause.over": "Il n'est plus en pause.",
  "record.later": "Choisissez aujourd'hui ou un jour passé.",
  "record.paid": "C'est déjà payé, ou l'argent est en route.",
  "record.unsure":
    "{provider} ne répond pas, et Pakshi ne sait donc pas si ceci a été payé en ligne. Réessayez dans quelques minutes, ou cherchez d'abord le paiement chez {provider}.",
  "note.not_there":
    "{staff} a regardé chez {provider}, qui ne répondait pas à Pakshi, et n'y a trouvé aucun paiement.",
  "did.money.look_again": "A interrogé le prestataire au sujet de {thing}",
  "record.uncounted": "L'argent pour ceci est déjà arrivé. Pakshi doit encore l'enregistrer.",
  "record.wrongAmount":
    "{provider} a reçu {has} pour ceci, ce qui n'est pas le montant demandé. Remboursez d'abord cette somme chez {provider}.",
  "record.over": "Plus personne ne peut payer ceci.",
  "record.needsBuyer": "L'acheteur doit faire un choix pour cet abonnement. Envoyez-lui le lien.",
  "record.unusable": "Cela ne peut pas être payé : {why}.",
  "mistake.notByHand":
    "Cela a été payé en ligne, ce ne peut donc pas être une erreur. Vous pouvez rembourser.",
  "ask.amount": "Indiquez un montant supérieur à zéro.",
  "ask.email": "Indiquez l'adresse e-mail, ou copiez le lien vous-même.",
  "bill.ofTheSite": "Le site a créé cette demande, vous ne pouvez donc pas la retirer.",
  "email.mistaken": "Un paiement noté par erreur",
  "email.mistakenWhen":
    "Quand vous aviez noté de l'argent qui n'est jamais arrivé, et que vous l'annulez.",
  "email.corrected": "Une facture corrigée",
  "email.correctedWhen": "Quand l'équipe remplace une facture qui n'était pas juste.",
  "email.bill": "Demande de paiement",
  "email.billDue": "Le dernier jour d'une facture à payer",
  "email.billDueWhen": "Le dernier jour pour payer une demande de paiement encore ouverte.",
  "email.billWhen": "Quand vous demandez de l'argent à quelqu'un dans le Studio.",
  "note.asked_again": "{staff} a redemandé ce paiement. Il avait été noté comme payé par erreur.",
  "note.asked": "{staff} a demandé un paiement pour « {title} ».",
  "mistake.chosen_owed":
    "Quelqu'un a déjà retiré cet argent, et l'acheteur doit encore payer. Regardez la nouvelle demande de paiement.",
  "mistake.chosen_cancel": "Quelqu'un a déjà retiré cet argent et annulé l'achat.",
  "mistake.counted":
    "Le temps payé par ceci a été compté pour un autre abonnement. Terminez d'abord celui-là.",
  "mistake.processing":
    "Le prochain paiement est en route depuis la banque. Réessayez quand il sera arrivé.",
  "note.owed": "L'argent n'est jamais arrivé, cette période est donc à payer de nouveau.",
  "alert.compare_own_money":
    "Une sauvegarde a été remise en place, et vous seul savez quels espèces et virements vous avez notés depuis le {day}. Notez-les de nouveau, sinon les acheteurs seront relancés.",
  "email.backByHand": "Remboursement à la main",
  "email.backByHandWhen":
    "Quand vous rendez de l'argent que vous aviez reçu vous-même, par exemple en espèces.",
  "kind.mistake": "erreur",
  "record.day": "Choisissez un jour des douze derniers mois.",
  "record.asksBuyer": "Indiquez qui a payé. La taxe ou la facture en dépend.",
  "ask.wrongEmail": "Ce n'est pas une adresse e-mail.",
  "ask.title": "Indiquez pour quoi c'est.",
  "ask.least": "Personne ne peut payer moins de {amount} en ligne.",
  "mistake.wentBack":
    "Vous avez déjà rendu une partie de cet argent, ce ne peut donc pas être une erreur. Remboursez plutôt le reste.",
});
