import { useWords } from "../i18n/words.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { words } from "./list-words.ts";

const usual = { en: {}, fr: {} };

/** The words of a list and its entries. Products aren't "online", they are in the shop. */
export function useListWords(collection: string) {
  const all = useWords(words);
  const own = useWords(additionsTo(collection).words ?? usual);
  return { ...all, ...own };
}
