import { translation } from "@repo/definition/texts";

const en = {
  "courier.askAgain": "These prices aren't there any more. Ask for them again.",
  "courier.boxUsed":
    "“{delivery}” gets its price for a box that you took away. Choose another box there first.",
  "courier.cancelThere": "Pakshi can't give a label of {title} back. Do that at {title}.",
  "courier.gone": "The site doesn't work with this courier any more.",
  "courier.moved": "The address of the order has changed since. Ask for the prices again.",
  "courier.old": "The label has the old address. Cancel it first.",
  "courier.noLabel": "There is no label for this parcel any more.",
  "courier.saidNo": "{title} says: {why}",
  "courier.sender":
    "Say first from where you send your parcels, with a name, a street, a town and a country.",
  "courier.silent": "{title} doesn't answer at the moment. Try again in a minute.",
  "courier.test": "{title} has a test key. Set a live key before booking a parcel.",
  "log.discarded": "Label destroyed",
  "did.couriers.discard": "Discarded the label for order {thing} before the refund arrived",
  "courier.used": "The parcel has left with this label already.",
  "courier.waits":
    "This order has a label that waits already. Send the parcel with it, or cancel it first.",
  "did.couriers.book": "Booked a courier for order {thing}",
  "did.couriers.cancel": "Cancelled the courier of order {thing}",
  "did.couriers.save": "Changed from where parcels are sent",
  "home.asked": "Nobody knows whether {title} booked the parcel of order {number}",
  "home.askedWhy":
    "It hasn't answered for an hour. Pakshi goes on asking. Look there before you send the parcel in another way.",
  "job.lookAtBooking": "Pakshi doesn't know what became of a parcel that was booked with a courier",
  "log.courier": "Courier",
} as const;

const fr = translation<typeof en>()({
  "courier.askAgain": "Ces prix ne sont plus disponibles. Demandez-les à nouveau.",
  "courier.boxUsed":
    "Le prix de « {delivery} » dépend d'un carton que vous retirez. Choisissez-y d'abord un autre carton.",
  "courier.cancelThere":
    "Pakshi ne peut pas annuler une étiquette de {title}. Faites-le chez {title}.",
  "courier.gone": "Le site ne travaille plus avec ce transporteur.",
  "courier.moved": "L'adresse de la commande a changé depuis. Demandez les prix à nouveau.",
  "courier.old": "L'étiquette porte l'ancienne adresse. Annulez-la d'abord.",
  "courier.noLabel": "Il n'y a plus d'étiquette pour ce colis.",
  "courier.saidNo": "{title} indique : {why}",
  "courier.sender":
    "Indiquez d'abord d'où vous envoyez vos colis, avec un nom, une rue, une ville et un pays.",
  "courier.silent": "{title} ne répond pas pour le moment. Réessayez dans une minute.",
  "courier.test":
    "{title} utilise une clé de test. Ajoutez une clé de production avant de réserver un colis.",
  "log.discarded": "Étiquette détruite",
  "did.couriers.discard": "A détruit l'étiquette de la commande {thing} avant le remboursement",
  "courier.used": "Le colis est déjà parti avec cette étiquette.",
  "courier.waits":
    "Cette commande a déjà une étiquette en attente. Envoyez le colis avec elle, ou annulez-la d'abord.",
  "did.couriers.book": "A réservé un transporteur pour la commande {thing}",
  "did.couriers.cancel": "A annulé le transporteur de la commande {thing}",
  "did.couriers.save": "A modifié l'adresse d'expédition des colis",
  "home.asked": "Personne ne sait si {title} a réservé le colis de la commande {number}",
  "home.askedWhy":
    "Pas de réponse depuis une heure. Pakshi continue de demander. Vérifiez là-bas avant d'envoyer le colis autrement.",
  "job.lookAtBooking": "Pakshi ne sait pas ce qu'est devenu un colis réservé chez un transporteur",
  "log.courier": "Transporteur",
});

export const couriers = { en, fr };
