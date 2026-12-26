import { useFormat, type Action } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import { choiceIn, mostAtOnce, useSend, type ListNow } from "../many/use-send.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { words as ofBills } from "./by-hand/words.ts";
import { words } from "./words.ts";

type Now = Pick<ListNow, "asked" | "total" | "seen">;

/** What staff can do to many bills that wait. */
export function useManyBills(now: Now) {
  const text = useWords(ofBills);
  const { payments } = usePageNames();
  const { number } = useFormat();
  const list: ListNow = {
    collection: { name: "payments", label: payments },
    area: "payments",
    ...now,
  };
  const send = useSend(list);
  const bulkActions = choiceIn(list, (choice): readonly Action[] => [
    {
      label: text.takeBack,
      onAction: () =>
        send({ call: "money.take_bill_back", input: {}, label: text.takeBack }, choice),
      asks: {
        kind: "stop",
        question: text.takeManyBackTitle(number(choice.count)),
        consequence: text.takeManyBackWhy,
        confirm: text.takeBack,
      },
    },
  ]);
  return useCan()("payments.record") ? { bulkActions, mostAtOnce } : {};
}

/** What staff can do to many memberships. No money goes back either way. */
export function useManyMemberships(now: Now) {
  const text = useWords(words);
  const { number } = useFormat();
  const collection = { name: "memberships", label: text.memberships };
  const list: ListNow = { collection, area: "memberships", ...now };
  const send = useSend(list);
  const bulkActions = choiceIn(list, (choice): readonly Action[] => {
    const count = number(choice.count);
    const end = (label: string, isNow: boolean) => () =>
      send({ call: "money.stop", input: { now: isNow }, label }, choice);
    return [
      {
        label: text.endLater,
        onAction: end(text.endLater, false),
        asks: {
          kind: "stop",
          question: text.endLaterTitle(count),
          consequence: text.endLaterWhy,
          confirm: text.endLater,
        },
      },
      {
        label: text.endNow,
        onAction: end(text.endNow, true),
        asks: {
          kind: "stop",
          question: text.endNowTitle(count),
          consequence: text.endNowWhy,
          confirm: text.endNow,
        },
      },
    ];
  });
  return useCan()("payments.record") ? { bulkActions, mostAtOnce } : {};
}
