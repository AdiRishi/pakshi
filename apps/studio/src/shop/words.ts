import { inLanguages } from "../i18n/words.ts";

/** What every shop has, in the words of whoever reads it. */
export const words = inLanguages({
  en: {
    products: "Products",
    categories: "Categories",
    title: "Name",
    description: "Description",
    images: "Pictures",
    variants: "Sizes, colours and prices",
    variant: {
      price: { label: "Price" },
      was: { label: "Price before the sale" },
      sku: { label: "SKU" },
      barcode: { label: "Barcode" },
      grams: { label: "Weight in grams" },
      hsCode: {
        label: "HS or HSN code",
        help: "The number of this kind of goods for customs, and on invoices in India.",
      },
      taxClass: {
        label: "Kind of goods for the tax",
        help: "Only for goods with another rate than the rest, such as books.",
      },
    },
    taxAndDelivery: "Tax and delivery",
    sameForAll: "What you write here counts for all sizes and colours.",
    differs: "Not the same for all of them now",
  },
  fr: {
    products: "Articles",
    categories: "Catégories",
    title: "Nom",
    description: "Description",
    images: "Photos",
    variants: "Tailles, couleurs et prix",
    variant: {
      price: { label: "Prix" },
      was: { label: "Prix avant les soldes" },
      sku: { label: "SKU" },
      barcode: { label: "Code-barres" },
      grams: { label: "Poids en grammes" },
      hsCode: {
        label: "Code SH",
        help: "Le numéro de ce type de marchandise pour la douane, et sur les factures en Inde.",
      },
      taxClass: {
        label: "Type de marchandise pour la taxe",
        help: "Seulement si le taux n'est pas celui des autres articles, comme pour les livres.",
      },
    },
    taxAndDelivery: "Taxe et livraison",
    sameForAll: "Ce que vous écrivez ici vaut pour toutes les tailles et couleurs.",
    differs: "Pas identique pour tous en ce moment",
  },
});
