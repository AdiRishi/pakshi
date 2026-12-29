import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { Story } from "../../money/story.tsx";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { words } from "./words.ts";

/** What happened to an order. */
export function Happened({ order }: { order: Order }) {
  const { story: text, colleague } = useWords(words);
  const money = useMoney();
  const seesMoney = useCan()("payments.read");
  const describe = useThings();
  const {
    id,
    number,
    status,
    at: placedAt,
    lines,
    paidAt,
    payBy,
    parcels,
    cancelledAt,
    returns,
    paid,
    buyer,
  } = order;
  const pickup = status === "ready" || status === "collected";
  const event = (at: number | null, said: string) => (at === null ? [] : [{ at, words: said }]);
  const story = [
    // The money is on its way, or staff wrote it down and it never came.
    // Or they pay at the door, and then the order was there long before its money.
    ...event(
      number !== null && (paidAt === null || payBy === "cash") ? placedAt : null,
      text.ordered(buyer.name),
    ),
    ...event(paidAt, seesMoney ? text.paid(buyer.name, money(paid)) : text.ordered(buyer.name)),
    ...parcels.flatMap(({ number: which, state, packedAt, sentAt, observations }) => [
      // One that is sent is packed only if staff took it back, and then it is no news.
      ...event(pickup ? packedAt : null, text.ready),
      ...event(
        sentAt,
        state === "delivered" && pickup
          ? text.collected
          : parcels.length > 1 || status === "part_sent"
            ? text.parcelSent(which)
            : text.sent,
      ),
      ...observations.flatMap(({ applied, state, at }) =>
        applied
          ? event(at, state === "sent" ? text.parcelSent(which) : text.parcelReported[state](which))
          : [],
      ),
    ]),
    ...returns.flatMap(({ at, by, things, amount, neverLeft, parcel }) => {
      const returned = things.flatMap(({ line, quantity }) => {
        const thing = lines.find(({ id }) => id === line);
        return thing ? [{ ...thing, quantity }] : [];
      });
      const [who, what] = [by ?? colleague, describe(returned)];
      return event(
        at,
        amount && seesMoney
          ? (parcel === null
              ? neverLeft
                ? text.leftOutWithMoney
                : text.backWithMoney
              : text.parcelCancelledWithMoney)(who, what, money(amount))
          : (parcel === null ? (neverLeft ? text.leftOut : text.back) : text.parcelCancelled)(
              who,
              what,
            ),
      );
    }),
    ...event(cancelledAt, text.cancelled),
  ];
  return (
    <Story
      story={story.toSorted((one, other) => one.at - other.at)}
      about={{ kind: "order", collection: null, id }}
    />
  );
}
