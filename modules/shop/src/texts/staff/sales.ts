import { translation } from "@repo/definition/texts";

const en = {
  "did.shop.export_orders": "Downloaded the orders of a time",
  "export.number": "Number",
  "export.paidOn": "Paid on",
  "export.status": "Status",
  "export.name": "Name",
  "export.email": "Email",
  "export.phone": "Phone",
  "export.address": "Address",
  "export.delivery": "Delivery",
  "export.things": "Things",
  "export.code": "Code",
  "export.subtotal": "Price of the things",
  "export.discount": "Discount",
  "export.deliveryPrice": "Price of the delivery",
  "export.total": "Total",
  "export.tax": "Tax in the total",
  "export.refunded": "Refunded",
  "export.currency": "Currency",
  "export.tooMany": "There are more than {most} orders in this time. Choose a shorter one.",
} as const;

const fr = translation<typeof en>()({
  "did.shop.export_orders": "A téléchargé les commandes d'une période",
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
  "export.tooMany":
    "Il y a plus de {most} commandes dans cette période. Choisissez-en une plus courte.",
});

export const sales = { en, fr };
