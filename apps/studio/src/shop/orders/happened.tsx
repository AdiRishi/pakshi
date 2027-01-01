import type { Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { Story } from "../../money/story.tsx";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { editWords } from "./edit-words.ts";
import { progressWords } from "./progress-words.ts";
import { words as returnWords } from "./returns/words.ts";
import { revisionWords } from "./revision-words.ts";
import { words } from "./words.ts";

/** What happened to an order. */
export function Happened({
  order,
  refunds,
  claims,
  revisions,
  proposals,
}: {
  order: Order;
  refunds: Answer<"orders.refunds">;
  claims: Answer<"orders.claims">;
  revisions: Answer<"orders.revisions">["history"];
  proposals: Answer<"orders.revisions">["proposals"];
}) {
  const { story: text, colleague } = useWords(words);
  const money = useMoney();
  const progress = useWords(progressWords);
  const afterSale = useWords(returnWords);
  const change = useWords(revisionWords);
  const edits = useWords(editWords);
  const describe = useThings();
  const {
    id,
    number,
    status,
    at: placedAt,
    lines,
    funding,
    parcels,
    cancelledAt,
    returns,
    buyer,
  } = order;
  const pickup = status === "ready" || status === "collected";
  const event = (at: number | null, said: string) => (at === null ? [] : [{ at, words: said }]);
  const story = [
    ...event(number === null ? null : placedAt, text.ordered(buyer.name)),
    ...(funding?.payments ?? []).flatMap(({ paidAt, state, purpose, amount }) => {
      if (state !== "paid" || amount.$money[0] === 0) return [];
      const paid =
        purpose === "deposit"
          ? progress.depositPaid
          : purpose === "balance"
            ? progress.balancePaid
            : text.paid;
      return event(paidAt, paid(buyer.name, money(amount)));
    }),
    ...revisions.map(({ number, by, at, before, after }) => ({
      at,
      words: [change.revision(number), by, describe([before]), describe([after])]
        .filter(Boolean)
        .join(" · "),
    })),
    ...proposals.flatMap((edit) => [
      ...event(
        edit.at === edit.until ? null : edit.at,
        [edits.sent, edit.by].filter(Boolean).join(" · "),
      ),
      ...event(
        edit.decidedAt,
        [edits.changes, edits.status[edit.status], edit.buyer ? edits.buyer : edit.decidedBy]
          .filter(Boolean)
          .join(" · "),
      ),
    ]),
    ...claims.map((claim) => ({
      at: claim.at,
      words: [
        claim.by,
        claim.kind === "replacement" ? afterSale.replacedParcel(claim.parcel) : afterSale.newOrder,
      ]
        .filter(Boolean)
        .join(" · "),
    })),
    ...refunds.map(({ at, amount }) => ({ at, words: progress.approved(money(amount)) })),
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
    ...returns.flatMap(({ at, by, things, amount, neverLeft, from, inspected }) => {
      const returned = things.flatMap(({ line, quantity }) => {
        const thing = lines.find(({ id }) => id === line);
        return thing ? [{ ...thing, quantity }] : [];
      });
      const [who, what] = [by ?? colleague, describe(returned)];
      if (inspected) return event(at, progress.inspected(who, what));
      return event(
        at,
        amount && funding
          ? (from !== "carrier"
              ? neverLeft
                ? text.leftOutWithMoney
                : text.backWithMoney
              : text.parcelCancelledWithMoney)(who, what, money(amount))
          : (from !== "carrier" ? (neverLeft ? text.leftOut : text.back) : text.parcelCancelled)(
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
