import { StaffRefusal } from "@repo/staff-client";
import { Notice, TextLink, toast, useFormat, useUi } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { backToList } from "../../lists/way.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { usePrintLabel } from "../couriers/print-label.ts";
import { batchWords } from "./batch-words.ts";
import { inTurns } from "./turns.ts";
import { words } from "./words.ts";

/** A step that somebody has just taken with one order or many, before they went on to another page. */
interface JustDone {
  /** With what people call each of them. */
  readonly orders: readonly {
    readonly id: string;
    readonly parcel: string;
    readonly name: string;
    /** The booking whose label is on it. */
    readonly label?: string | undefined;
  }[];
  readonly step: "sent" | "ready";
  readonly at: number;
}
declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Only the page that came after it says so, and none that somebody opens later. */
    justDone?: JustDone;
  }
}

type Done = JustDone["orders"][number];
type Refused = readonly {
  readonly order: Done;
  readonly why: string;
  /** Nobody refused it, so it can still work. */
  readonly canTryAgain: boolean;
}[];

/** Whether a parcel is in the shop as it was before the step, whoever took it back. */
const isBack = async (order: string, parcel: string) => {
  const { status, parcels } = await api.call("orders.get", { order });
  const now = parcels.find(({ id }) => id === parcel);
  return status !== "cancelled" && (!now || (now.state === "packed" && now.sentAt === null));
};

/** The buyer hears of a step after half a minute. The way back ends a little before that. */
const mindChanges = 25_000;

/**
 * Says what was done to the orders before, with a way back for some seconds. It stands in the page, because
 * a message above it would cover the number of the order that somebody packs now.
 */
export function JustDoneNotice() {
  const done = useLocation({ select: ({ state }) => state.justDone });
  return (
    <output className="block empty:hidden">{done && <Done key={done.at} done={done} />}</output>
  );
}

export function Done({
  done: { orders, step, at },
  batch = false,
}: {
  done: JustDone;
  batch?: boolean;
}) {
  const packing = useWords(batchWords);
  const text = useWords(words);
  const { number } = useFormat();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [isOver, setIsOver] = useState(() => Date.now() > at + mindChanges);
  useEffect(() => {
    const timer = setTimeout(() => setIsOver(true), at + mindChanges - Date.now());
    return () => clearTimeout(timer);
  }, [at]);
  const { explain } = useUi();
  const printLabel = usePrintLabel();
  /** Those that didn't come back, with why. */
  const [refused, setRefused] = useState<Refused>([]);
  const [first, ...others] = orders;
  if (!first) return null;
  const [name, count] = [first.name, number(orders.length)];
  const isOne = !others.length;
  const takeBack = (some: readonly Done[]) => ({
    label: text.takeBack,
    about:
      some.length === 1
        ? text.order(some[0]?.name ?? "")
        : text.sendManyTitle(some.length, number(some.length)),
    // It stays in its place, so that nothing moves under a finger.
    isDisabled: isOver,
    onAction: async () => {
      const failed = await inTurns(some, async ({ id, parcel }) => {
        try {
          await api.call("orders.step_back", { id, parcel, from: step });
        } catch (error) {
          // The answer to the first try can have got lost, and then it is taken back already.
          if (!(error instanceof StaffRefusal) || !(await isBack(id, parcel))) throw error;
        }
      });
      await refreshShopAndMoney(client);
      const now = [
        ...refused.filter(({ canTryAgain }) => !canTryAgain),
        ...[...failed].map(([order, why]) => ({
          order,
          why: explain(why),
          canTryAgain: !(why instanceof StaffRefusal),
        })),
      ];
      setRefused(now);
      if (now.length) return;
      toast.success(isOne ? text.isTakenBack(name) : text.areTakenBack(orders.length, count));
      await (isOne
        ? navigate({ to: "/orders/$order", params: { order: name } })
        : navigate({ to: "/orders", ...backToList("orders.list") }));
    },
  });
  if (refused.length) {
    const again = refused.flatMap(({ order, canTryAgain }) => (canTryAgain ? [order] : []));
    const back = orders.length - refused.length;
    return (
      <Notice
        tone="bad"
        title={text.notTakenBack(refused.length, number(refused.length))}
        actions={again.length ? [takeBack(again)] : []}
      >
        {back > 0 && <p>{text.areTakenBack(back, number(back))}</p>}
        <ul>
          {refused.map(({ order, why }) => (
            <li key={order.id}>
              <TextLink link={<Link to="/orders/$order" params={{ order: order.name }} />}>
                {order.name}
              </TextLink>
              : {why}
            </li>
          ))}
        </ul>
      </Notice>
    );
  }
  return (
    <Notice
      tone="good"
      actions={[
        ...(first.label === undefined ? [] : [printLabel.again(first.label, name)]),
        takeBack(orders),
      ]}
    >
      {batch ? packing.allSent : step === "sent" ? text.isSent(name) : text.isReady(name)}
    </Notice>
  );
}
