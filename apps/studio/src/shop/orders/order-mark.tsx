import { Mark, useFormat, type Tone } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { ListedOrder, OrderStatus } from "../data.ts";
import { words } from "./words.ts";

const tones: Record<OrderStatus, Tone> = {
  started: "neutral",
  unpaid: "neutral",
  to_send: "waiting",
  to_collect: "waiting",
  ready: "neutral",
  part_sent: "waiting",
  sent: "good",
  not_delivered: "bad",
  delivered: "good",
  collected: "good",
  cancelled: "neutral",
};

/** Where an order stands, and whether something in it is missing. */
export function OrderMark({
  order: { status, missing, comesOn, isDueAtDoor },
}: {
  order: Pick<ListedOrder, "status" | "missing" | "comesOn" | "isDueAtDoor">;
}) {
  const { day } = useFormat();
  const text = useWords(words);
  return (
    <span className="inline-flex flex-wrap gap-x-3">
      <Mark tone={tones[status]}>{text.status[status]}</Mark>
      {isDueAtDoor && <Mark tone="neutral">{text.cash}</Mark>}
      {comesOn && <Mark tone="waiting">{text.waitsUntil(day(comesOn))}</Mark>}
      {missing > 0 && <Mark tone="bad">{text.missing(missing)}</Mark>}
    </span>
  );
}
