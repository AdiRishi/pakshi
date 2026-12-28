import { translation } from "@repo/definition/texts";

const en = {
  "did.stock.reserve": "Reserved stock",
  "did.stock.release": "Released a stock reservation",
  "did.stock.transfer": "Sent stock to another location",
  "did.stock.receive_transfer": "Recorded a stock transfer receipt",
  "did.stock.save_location": "Saved a stock location",
  "did.stock.set_components": "Changed the stock items for a variant",
  "did.stock.create_item": "Created a stock item",
  "did.stock.count_level": "Counted an item at a location",
  "did.stock.expect": "Recorded a delivery of {thing}",
  "did.stock.arrive": "Closed a delivery of {thing}",
  "did.stock.reschedule": "Changed the expected date for {thing}",
  "stock.day": "Expected on",
  "stock.units": "Expected quantity",
  "stock.received": "Received quantity",
  "stock.past": "Choose today or a later day.",
  "stock.deliveryChanged":
    "Check the delivery again. It has changed or the quantity is higher than expected.",
  "stock.tracking":
    "Finish counting this size and close any open deliveries before changing how you track it.",
  "stock.noEmail":
    "To email buyers, the shop needs email and you need permission to fulfil orders.",
  "stock.late": "Overdue deliveries",
  "stock.lateWhy": "Check what arrived or change the expected day in the inventory.",
  "stock.notHere": "Some items aren't on the shelf yet. Check the order again.",
  "stock.moved": "Change of expected date",
  "stock.movedWhen": "When staff change a delivery date and choose to tell waiting buyers.",
  "did.stock.set_warnings": "Changed {thing}",
  "stock.warnings": "low stock warnings",
  "stock.usual": "Shop default",
  "stock.email": "Low stock",
  "stock.when": "Once a day if more items are running out.",
  "stock.subject": "{site} is running low on stock",
  "stock.heading": "Stock is running low",
  "stock.opening":
    "These items have fallen below their warning levels. The numbers show how many are still free to sell.",
  "stock.open": "Open inventory",
  "stock.site": "Site name",
  "stock.more":
    "The full list is in the inventory. The rest will follow in the next email if stock is still low.",
  "stock.job": "Staff could not get the low stock email.",
  "did.stock.count": "Counted {thing}",
  "did.stock.receive": "Received {thing}",
  "did.stock.take_out": "Took {thing} out of stock",
  "home.count": "Stock to count",
  "home.countWhy": "Nobody can buy these until you say how many there are.",
  "log.andOthers": "{thing}, and others",
  "stock.gone":
    "Some of these were sent in the meantime, or there are fewer. Look at the number again.",
  "stock.changed": "Someone counted this item while you were working. Check the new number.",
  "stock.otherOnce": "This was saved already, with other numbers. Look at the history.",
  "stock.twice": "Two of these numbers are for the same thing. Leave one out.",
  "stock.noVariant": "No product in the shop has a variant {id}.",
  "home.short": "Things that are missing",
  "home.shortWhy":
    "Buyers have paid for more of these than there is. Get more, or cancel one of the orders.",
} as const;

const fr = translation<typeof en>()({
  "did.stock.reserve": "A réservé des articles",
  "did.stock.release": "A libéré les articles réservés",
  "did.stock.transfer": "A envoyé des articles vers un autre site",
  "did.stock.receive_transfer": "A enregistré la réception d'un transfert",
  "did.stock.save_location": "A enregistré un lieu de stockage",
  "did.stock.set_components": "A modifié les articles d'une variante",
  "did.stock.create_item": "A créé un article en stock",
  "did.stock.count_level": "A compté un article sur un site",
  "did.stock.expect": "A enregistré une livraison de {thing}",
  "did.stock.arrive": "A clôturé une livraison de {thing}",
  "did.stock.reschedule": "A modifié la date prévue pour {thing}",
  "stock.day": "Date prévue",
  "stock.units": "Quantité prévue",
  "stock.received": "Quantité reçue",
  "stock.past": "Choisissez aujourd'hui ou une date ultérieure.",
  "stock.deliveryChanged":
    "Vérifiez la livraison. Elle a changé ou la quantité dépasse les prévisions.",
  "stock.tracking":
    "Comptez cette taille et clôturez les livraisons en cours avant de changer le suivi du stock.",
  "stock.noEmail":
    "La boutique doit avoir une adresse d'envoi et vous devez avoir le droit de préparer des commandes.",
  "stock.late": "Livraisons en retard",
  "stock.lateWhy": "Vérifiez ce qui est arrivé ou modifiez la date prévue dans l'inventaire.",
  "stock.notHere": "Certains articles ne sont pas encore en stock. Vérifiez la commande.",
  "stock.moved": "Changement de date prévue",
  "stock.movedWhen":
    "Lorsque l'équipe modifie la date d'une livraison et choisit de prévenir les acheteurs.",
  "did.stock.set_warnings": "A modifié {thing}",
  "stock.warnings": "les alertes de stock",
  "stock.usual": "Seuil par défaut",
  "stock.email": "Stock faible",
  "stock.when": "Une fois par jour si de nouveaux articles passent sous leur seuil d'alerte.",
  "stock.subject": "Le stock de {site} est faible",
  "stock.heading": "Le stock est faible",
  "stock.opening":
    "Ces articles sont passés sous leur seuil d'alerte. Les nombres indiquent les quantités encore disponibles à la vente.",
  "stock.open": "Ouvrir l'inventaire",
  "stock.site": "Nom du site",
  "stock.more":
    "La liste complète figure dans l'inventaire. Les autres articles figureront dans le prochain e-mail si leur stock reste faible.",
  "stock.job": "L'équipe n'a pas pu recevoir l'alerte de stock.",
  "did.stock.count": "A compté {thing}",
  "did.stock.receive": "A reçu {thing}",
  "did.stock.take_out": "A retiré {thing} du stock",
  "home.count": "Stock à compter",
  "home.countWhy": "Personne ne peut les acheter avant que vous indiquiez leur nombre.",
  "log.andOthers": "{thing}, et d'autres",
  "stock.gone":
    "Certains ont été envoyés entre-temps, ou il y en a moins. Vérifiez à nouveau le nombre.",
  "stock.changed": "Quelqu'un a compté cet article entre-temps. Vérifiez le nouveau nombre.",
  "stock.otherOnce": "C'est déjà enregistré, avec d'autres nombres. Regardez l'historique.",
  "stock.twice": "Deux de ces nombres sont pour le même article. Retirez-en un.",
  "stock.noVariant": "Aucun article de la boutique n'a de variante {id}.",
  "home.short": "Articles qui manquent",
  "home.shortWhy":
    "Des acheteurs en ont payé plus qu'il n'y en a. Commandez-en, ou annulez une des commandes.",
});

export const stock = { en, fr };
