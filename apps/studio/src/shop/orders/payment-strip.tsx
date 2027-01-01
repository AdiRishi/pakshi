import { math } from "@repo/definition/numbers/site";
import { useFormat } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { ListedOrder } from "../data.ts";
import { progressWords } from "./progress-words.ts";
import { words } from "./words.ts";

type Breakdown = Pick<
  NonNullable<ListedOrder["funding"]>,
  "retained" | "due" | "checking" | "refunded" | "goingBack" | "disputed"
>;

const pending =
  "bg-[repeating-linear-gradient(-45deg,var(--ui-warning)_0_2px,var(--ui-muted)_2px_5px)]";

export function PaymentStrip({
  retained,
  due,
  checking,
  refunded,
  goingBack,
  disputed,
}: Breakdown) {
  const text = useWords(progressWords);
  const labels = useWords(words);
  const { money } = useFormat();
  const [, currency] = retained.$money;
  const confirmed = refunded.$money[0];
  const waiting = goingBack.$money[0];
  const contested = disputed.$money[0];
  const remaining = math.fromWire(retained).minus(math.fromWire(goingBack)).units;
  const parts = [
    {
      label: waiting ? text.expected : confirmed || contested ? text.kept : text.paid,
      amount: remaining,
      color: "bg-solid",
    },
    { label: labels.refunded, amount: confirmed, color: "bg-muted-foreground" },
    { label: text.pending, amount: waiting, color: pending },
    { label: text.disputed, amount: contested, color: "bg-destructive" },
    { label: text.checking, amount: checking.$money[0], color: pending },
    {
      label: text.due,
      amount: math.fromWire(due).minus(math.fromWire(checking)).units,
      color: "border border-muted-foreground",
    },
  ].filter((part) => part.amount > 0);
  if (!parts.length) return null;
  return (
    <div className="grid gap-2">
      {parts.length > 1 && (
        <div className="flex h-2 gap-0.5" aria-hidden>
          {parts.map(({ label, amount, color }) => (
            <span key={label} className={color} style={{ flex: amount }} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {parts.map(({ label, amount, color }) => (
          <span key={label} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={`size-2 rounded-xs ${color}`} />
            {label} <strong className="tabular-nums">{money(amount, currency)}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}
