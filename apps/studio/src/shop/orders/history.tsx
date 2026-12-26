import { useTranslation } from "react-i18next";

import { useMoney } from "../../money/names.ts";
import { Story } from "../../money/story.tsx";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";

/** What happened to an order, the oldest first. */
export function History({ order }: { order: Order }) {
  const { t } = useTranslation();
  const money = useMoney();
  const seesMoney = useCan()("payments.read");
  const describe = useThings();
  const { lines, paidAt, readyAt, sentAt, cancelledAt, status, returns, total, buyer } = order;
  const event = (at: number | null, words: string) => (at === null ? [] : [{ at, words }]);
  const story = [
    ...event(
      paidAt,
      seesMoney
        ? t("orders.story.paid", { name: buyer.name, amount: money(total) })
        : t("orders.story.ordered", { name: buyer.name }),
    ),
    ...event(readyAt, t("orders.story.ready")),
    ...event(sentAt, t(status === "collected" ? "orders.story.collected" : "orders.story.sent")),
    ...returns.flatMap(({ at, by, things, amount }) => {
      const returned = things.flatMap(({ line, quantity }) => {
        const thing = lines.find(({ id }) => id === line);
        return thing ? [{ ...thing, quantity }] : [];
      });
      const words = {
        things: describe(returned),
        by: by ?? t("saving.colleague"),
        amount: amount && money(amount),
      };
      return event(
        at,
        t(amount && seesMoney ? "orders.story.backWithMoney" : "orders.story.back", words),
      );
    }),
    ...event(cancelledAt, t("orders.story.cancelled")),
  ];
  return (
    <Story
      story={story.toSorted((one, other) => one.at - other.at)}
      about={{ kind: "order", collection: null, id: order.id }}
    />
  );
}
