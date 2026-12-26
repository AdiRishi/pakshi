import { Mark } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import type { ListedOrder } from "../data.ts";
import { words } from "./words.ts";

/** Whether a label of this order waits for its parcel. */
export function LabelMark({ order: { label } }: { order: ListedOrder }) {
  const { waits } = useWords(words);
  if (!useCan()("orders.fulfil")) return null;
  return label && <Mark tone="waiting">{waits[label]}</Mark>;
}
