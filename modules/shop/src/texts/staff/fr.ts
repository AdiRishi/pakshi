import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "code.gone": "Ce code n'existe plus. Quelqu'un l'a supprimé.",
  "code.taken": "Il y a déjà un code avec ce nom.",
  "delivery.country": "Choisissez au moins un des pays où la boutique livre.",
  "delivery.name": "Donnez-lui un nom que les acheteurs comprennent.",
  "home.count": "Stock à compter",
  "home.countWhy": "Personne ne peut les acheter avant que vous indiquiez leur nombre.",
  "home.noDelivery": "Personne ne peut encore acheter",
  "home.noDeliveryWhy": "La boutique a des articles, mais aucun prix de livraison.",
  "home.pack": "Commandes à préparer",
  "job.follow": "Un article peut manquer dans ses catégories et dans la recherche",
  "job.tellBuyer": "Un acheteur n'a pas reçu l'e-mail au sujet de sa commande",
  "order.address": "Indiquez où va cette commande.",
  "order.name": "Indiquez le nom du destinataire.",
  "order.changed": "Quelqu'un a modifié cette commande entre-temps. Vérifiez-la à nouveau.",
  "order.country":
    "L'acheteur a payé la livraison dans un pays. Pour un autre, annulez la commande et demandez-lui de la passer à nouveau.",
  "order.email": "Indiquez une adresse e-mail, comme asha@example.com.",
  "order.phone":
    "Écrivez un numéro de téléphone. Les livreurs y appellent l'acheteur avant de venir.",
  "order.none": "Cette commande n'existe pas.",
  "order.tracking": "Collez l'adresse entière, comme https://www.laposte.fr/suivi/AB123.",
  "price.wrong": "Indiquez un montant en {currency}, pas en dessous de zéro.",
  "return.all":
    "Il ne resterait rien de cette commande. Annulez-la, pour que l'acheteur récupère tout.",
  "return.amount": "Indiquez un montant positif en {currency}.",
  "return.doneBefore":
    "Votre premier essai a réussi. Fermez cette fenêtre pour voir ce qui est revenu.",
  "return.stockBack":
    "Cette commande a été annulée avant son envoi, ses articles sont donc déjà de retour dans le stock.",
  "return.tooMany": "La commande n'en a plus autant.",
  "stock.bought":
    "Quelqu'un en a acheté entre-temps, il en resterait donc moins que zéro. Vérifiez à nouveau le nombre.",
  "variant.taken":
    "Une de ces variantes appartient à un autre article. Retirez-la ici et ajoutez-la de nouveau, pour qu'elle ait son propre prix et son propre stock.",
  "export.number": "Numéro",
  "export.paidOn": "Payée le",
  "export.status": "État",
  "export.name": "Nom",
  "export.email": "E-mail",
  "export.phone": "Téléphone",
  "export.address": "Adresse",
  "export.delivery": "Livraison",
  "export.things": "Articles",
  "export.code": "Code",
  "export.subtotal": "Prix des articles",
  "export.discount": "Réduction",
  "export.deliveryPrice": "Prix de la livraison",
  "export.total": "Total",
  "export.tax": "Taxe dans le total",
  "export.refunded": "Remboursé",
  "export.currency": "Devise",
  "state.paid": "À préparer",
  "state.ready": "Prête",
  "state.sent": "Envoyée",
  "state.collected": "Retirée",
  "state.cancelled": "Annulée",
  "export.tooMany":
    "Il y a plus de {most} commandes dans cette période. Choisissez-en une plus courte.",
});
