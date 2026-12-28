import { inLanguages } from "../i18n/words.ts";

/** What every shop has, in the words of whoever reads it. */
export const words = inLanguages({
  en: {
    products: "Products",
    categories: "Categories",
    product: {
      title: { label: "Name" },
      description: { label: "Description" },
      images: { label: "Pictures" },
      variants: { label: "Sizes, colours and prices" },
      categoryIds: { label: "Categories" },
      tags: { label: "Tags", help: "Words with commas between them, such as: linen, summer." },
    },
    variant: {
      sku: { label: "SKU" },
      barcode: { label: "Barcode" },
      grams: { label: "Weight in grams" },
      hsCode: {
        label: "HS or HSN code",
        help: "The number of this kind of goods for customs, and on invoices in India.",
      },
      taxClass: {
        label: "Kind of goods for the tax",
        help: "Only for goods with another rate than the rest, such as books. Settings, Tax has the kinds. It counts once you publish the product.",
      },
    },
    category: {
      title: { label: "Name" },
      parentId: {
        label: "Inside of",
        help: "A category also has the products of those that are inside of it.",
      },
      image: { label: "Picture" },
      description: { label: "Description" },
      position: {
        label: "Place in the menu",
        help: "Such as 1 for the first. Those without a number come after it, by their names.",
      },
      rule: {
        label: "Products that come by themselves",
        help: "Beside those that somebody puts into this category.",
      },
      onlyInStock: { label: "Hide what is sold out" },
      firstIds: {
        label: "Products that stand first",
        help: "In this order. The others of this category follow, the newest first.",
      },
    },
    rule: {
      tags: { label: "Tags", help: "With one of these tags, such as: linen, summer." },
      days: { label: "New for so many days" },
    },
    columns: {
      price: "Price",
      recommended: "Recommended price",
      stock: "In stock",
      sku: "SKU",
      barcode: "Barcode",
    },
    recommendedHelp: "The price the maker suggests or prints on the product, such as the MRP.",
    taxAndDelivery: "Tax and delivery",
    sameForAll: "What you write here counts for all sizes and colours.",
    differs: "Not the same for all of them now",
  },
  fr: {
    products: "Articles",
    categories: "Catégories",
    product: {
      title: { label: "Nom" },
      description: { label: "Description" },
      images: { label: "Photos" },
      variants: { label: "Tailles, couleurs et prix" },
      categoryIds: { label: "Catégories" },
      tags: { label: "Étiquettes", help: "Des mots séparés par des virgules : lin, été." },
    },
    variant: {
      sku: { label: "SKU" },
      barcode: { label: "Code-barres" },
      grams: { label: "Poids en grammes" },
      hsCode: {
        label: "Code SH",
        help: "Le numéro de ce type de marchandise pour la douane, et sur les factures en Inde.",
      },
      taxClass: {
        label: "Type de marchandise pour la taxe",
        help: "Seulement si le taux n'est pas celui des autres articles, comme pour les livres. Les types sont dans Réglages, Taxes. Il compte dès que vous publiez l'article.",
      },
    },
    category: {
      title: { label: "Nom" },
      parentId: {
        label: "Dans la catégorie",
        help: "Une catégorie a aussi les articles de celles qu'elle contient.",
      },
      image: { label: "Photo" },
      description: { label: "Description" },
      position: {
        label: "Place dans le menu",
        help: "Par exemple 1 pour la première. Celles sans numéro suivent, par leur nom.",
      },
      rule: {
        label: "Articles qui viennent d'eux-mêmes",
        help: "En plus de ceux que quelqu'un met dans cette catégorie.",
      },
      onlyInStock: { label: "Cacher ce qui est épuisé" },
      firstIds: {
        label: "Articles en premier",
        help: "Dans cet ordre. Les autres de cette catégorie suivent, les plus récents d'abord.",
      },
    },
    rule: {
      tags: { label: "Étiquettes", help: "Avec une de ces étiquettes : lin, été." },
      days: { label: "Nouveau pendant ce nombre de jours" },
    },
    columns: {
      price: "Prix",
      recommended: "Prix conseillé",
      stock: "En stock",
      sku: "SKU",
      barcode: "Code-barres",
    },
    recommendedHelp: "Le prix que le fabricant conseille ou imprime sur le produit.",
    taxAndDelivery: "Taxe et livraison",
    sameForAll: "Ce que vous écrivez ici vaut pour toutes les tailles et couleurs.",
    differs: "Pas identique pour tous en ce moment",
  },
});
