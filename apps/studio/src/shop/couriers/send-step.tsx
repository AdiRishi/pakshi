import { Button, Loading, NextStep, Notice } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { useSite } from "../../shell/site.ts";
import { piecesOf, usePackTitle } from "../orders/pieces.tsx";
import { SendByHand } from "../orders/send-by-hand.tsx";
import type { StepProps } from "../orders/use-send.ts";
import { Asked } from "./asked.tsx";
import { Book } from "./book.tsx";
import { couriersQuery, isSetUp, type Couriers, packingQuery, waitingOf } from "./data.ts";
import { LabelWaits } from "./label-waits.tsx";
import { words } from "./words.ts";

/** How the next parcel of an order leaves: with a courier that the site brings, or in another way. */
export function SendStep(props: StepProps) {
  const { order } = props;
  const text = useWords(words);
  const hasCourier = Boolean(useSite().shop?.hasCouriers) && order.paidAt !== null;
  const all = useQuery({ ...couriersQuery, enabled: hasCourier });
  const packing = useQuery({ ...packingQuery(order), enabled: hasCourier });
  const [isByHand, setIsByHand] = useState(false);
  const title = usePackTitle(order, piecesOf(order).counts);
  if (hasCourier && (all.isPending || packing.isPending))
    return (
      <NextStep title={title}>
        <Loading lines={3} />
      </NextStep>
    );
  // Whoever has a number can send it all the same, also while Pakshi can't say more about a courier.
  if (!all.data || !hasCourier || !packing.data) return <SendByHand {...props} />;
  if (!isByHand) {
    const byHand = (
      <Button label={text.byHand} variant="quiet" onAction={() => setIsByHand(true)} />
    );
    const waiting = waitingOf(packing.data);
    if (waiting)
      return (
        <Found key={waiting.state}>
          {waiting.state === "booked" ? (
            <LabelWaits {...props} booking={waiting} />
          ) : (
            <Asked {...props} booking={waiting} otherWay={byHand} />
          )}
        </Found>
      );
    if (isSetUp(all.data))
      return <Book {...props} couriers={all.data} packing={packing.data} otherWay={byHand} />;
  }
  return (
    <div className="grid gap-5">
      {!isSetUp(all.data) && <NotSetUp {...all.data} />}
      <SendByHand
        {...props}
        otherWay={
          isSetUp(all.data) && (
            <Button label={text.withCourier} variant="quiet" onAction={() => setIsByHand(false)} />
          )
        }
      />
    </div>
  );
}

/** What came of a booking. The form for it is gone, and the focus with it. */
function Found({ children }: { children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) element.current?.focus();
  }, []);
  return (
    <div ref={element} tabIndex={-1} className="scroll-mt-20 outline-none">
      {children}
    </div>
  );
}

function NotSetUp({ couriers: [courier], sender }: Couriers) {
  const text = useWords(words);
  const canFinish = useCan()("settings.edit");
  return (
    <Notice
      title={text.notSetUp(courier?.title ?? "")}
      actions={
        canFinish
          ? [{ label: text.openSettings, link: <Link to="/settings/delivery/courier" /> }]
          : []
      }
    >
      {courier?.state === "test" && text.isTest(courier.title)}{" "}
      {courier?.missing.length ? text.noKey : ""} {!sender && text.noSender}{" "}
      {!canFinish && text.ownerDoes}
    </Notice>
  );
}
