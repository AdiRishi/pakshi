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
    parcels,
    cancelledAt,
    address,
    returns,
    total,
    buyer,
  } = order;
  const event = (at: number | null, said: string) => (at === null ? [] : [{ at, words: said }]);
  const story = [
    // The money is on its way, or staff wrote it down and it never came.
    ...event(paidAt === null && number !== null ? placedAt : null, text.ordered(buyer.name)),
    ...event(paidAt, seesMoney ? text.paid(buyer.name, money(total)) : text.ordered(buyer.name)),
    ...parcels.flatMap(({ number: which, state, packedAt, sentAt }) => [
      // One that is sent is packed only if staff took it back, and then it is no news.
      ...event(address === null ? packedAt : null, text.ready),
      ...event(
        sentAt,
        state === "delivered"
          ? text.collected
          : parcels.length > 1 || status === "part_sent"
            ? text.parcelSent(which)
            : text.sent,
      ),
    ]),
    ...returns.flatMap(({ at, by, things, amount, neverLeft }) => {
      const returned = things.flatMap(({ line, quantity }) => {
        const thing = lines.find(({ id }) => id === line);
        return thing ? [{ ...thing, quantity }] : [];
      });
      const [who, what] = [by ?? colleague, describe(returned)];
      return event(
        at,
        amount && seesMoney
          ? (neverLeft ? text.leftOutWithMoney : text.backWithMoney)(who, what, money(amount))
          : (neverLeft ? text.leftOut : text.back)(who, what),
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
