import { Mark } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import type { ListedOrder } from "../data.ts";
import { labelOf } from "./pretended.ts";
import { words } from "./words.ts";

/** Whether a label of this order waits for its parcel. */
export function LabelMark({ order: { id } }: { order: ListedOrder }) {
  const { waits } = useWords(words);
  const { data: label } = useQuery({
    queryKey: ["couriers.labels", id],
    queryFn: () => labelOf(id),
    enabled: useCan()("orders.fulfil"),
  });
  return label && <Mark tone="waiting">{waits[label]}</Mark>;
}
