import { translation } from "@repo/definition/texts";

const en = {
  "did.shop.copy_product": "Made a copy, {thing}",
  "job.follow": "A product may be missing from its categories and from the search",
  "variant.taken":
    "One of these variants belongs to another product. Remove it here and add it again, so that it gets a price and a stock of its own.",
} as const;

const fr = translation<typeof en>()({
  "did.shop.copy_product": "A fait une copie, {thing}",
  "job.follow": "Un article peut manquer dans ses catégories et dans la recherche",
  "variant.taken":
    "Une de ces variantes appartient à un autre article. Retirez-la ici et ajoutez-la de nouveau, pour qu'elle ait son propre prix et son propre stock.",
});

export const products = { en, fr };
