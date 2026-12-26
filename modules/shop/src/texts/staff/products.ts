import { translation } from "@repo/definition/texts";

const en = {
  "did.shop.copy_product": "Made a copy, {thing}",
  "import.sameSize": "Two rows describe the same size. Check their SKUs and options.",
  "did.shop.import_products": "Imported products from a file",
  "import.several":
    "This fits more than one product of the shop. Correct the SKU, or write the address of the one that it is.",
  "job.follow": "A product may be missing from its categories and from the search",
  "variant.taken":
    "One of these variants belongs to another product. Remove it here and add it again, so that it gets a price and a stock of its own.",
} as const;

const fr = translation<typeof en>()({
  "did.shop.copy_product": "A fait une copie, {thing}",
  "import.sameSize":
    "Deux lignes décrivent la même variante. Vérifiez les références et les options.",
  "did.shop.import_products": "A importé des articles d'un fichier",
  "import.several":
    "Ceci correspond à plusieurs articles de la boutique. Corrigez le SKU, ou écrivez l'adresse de celui dont il s'agit.",
  "job.follow": "Un article peut manquer dans ses catégories et dans la recherche",
  "variant.taken":
    "Une de ces variantes appartient à un autre article. Retirez-la ici et ajoutez-la de nouveau, pour qu'elle ait son propre prix et son propre stock.",
});

export const products = { en, fr };
