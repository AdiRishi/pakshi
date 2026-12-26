import { Notice } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import type { ListAddress } from "./address.ts";
import { words } from "./words.ts";

interface LostFiltersProps {
  /** What the address asks for, and what of it the list can still answer. */
  asked: ListAddress;
  known: ListAddress;
}

/** Says that a list shows more than its address asked for. */
export function LostFilters({ asked, known }: LostFiltersProps) {
  const text = useWords(words);
  const isLost = Object.keys(asked.filters ?? {}).some((name) => !known.filters?.[name]);
  return isLost && <Notice tone="waiting">{text.filterLost}</Notice>;
}
