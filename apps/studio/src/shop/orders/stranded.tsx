import { Button, NextStep, toast } from "@repo/ui";
import { Check, PackageCheck, PackageOpen } from "lucide-react";
import { useState } from "react";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { CameBack } from "./came-back.tsx";
import { Cancel } from "./cancel.tsx";
import { isUndecided, type Parcel } from "./parcel-list.tsx";
import { Return } from "./return.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

/** The parcels that wait for somebody, because they didn't arrive or did so too late. */
export const Stranded = ({ order }: { order: Order }) =>
  order.parcels.map((parcel) => {
    const props = { order, parcel };
    if (parcel.arrivedAt !== null) return <Arrived key={parcel.id} {...props} />;
    if (parcel.isUnseen) return <LookInside key={parcel.id} {...props} />;
    return isUndecided(parcel) && <Decide key={parcel.id} {...props} />;
  });

interface ParcelProps {
  order: Order;
  parcel: Parcel;
}

/** Code said that it is back, and nobody knows yet what of it can be sold. */
function LookInside({ order, parcel }: ParcelProps) {
  const text = useWords(words);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <NextStep
      title={text.parcelIsBack(parcel.number)}
      {...(useCan()("orders.fulfil") && {
        action: {
          label: text.sayUnfit,
          icon: <PackageOpen aria-hidden />,
          onAction: () => setIsOpen(true),
        },
      })}
    >
      <p>{text.lookWhy}</p>
      {isOpen && <CameBack order={order} parcel={parcel} onClose={() => setIsOpen(false)} />}
    </NextStep>
  );
}

function Arrived({ order: { id }, parcel: { number, state, decided } }: ParcelProps) {
  const text = useWords(words);
  const call = useOrderCall();
  return (
    <NextStep
      title={text.parcelArrived(number)}
      {...(useCan()("orders.fulfil") && {
        action: {
          label: text.seen,
          icon: <Check aria-hidden />,
          onAction: () => call("orders.arrival_seen", { id, parcel: number }),
        },
      })}
    >
      {decided === "cancelled"
        ? text.arrivedCancelled
        : state === "delivered"
          ? text.arrivedAgain
          : text.arrivedTwice}
    </NextStep>
  );
}

function Decide({ order, parcel }: ParcelProps) {
  const text = useWords(words);
  const can = useCan();
  const call = useOrderCall();
  const [isCancelling, setIsCancelling] = useState(false);
  const { id, lines, paidAt } = order;
  const { number, state, things } = parcel;
  const inIt = things.reduce((sum, { quantity }) => sum + quantity, 0);
  const all = lines.reduce((sum, { quantity, cancelled }) => sum + quantity - cancelled, 0);
  const close = () => setIsCancelling(false);
  // Without its things, nothing would be left of the order.
  const isAll = inIt === all;
  const canCancel = isAll ? can("payments.refund") : can("orders.edit") && paidAt !== null;
  return (
    <NextStep
      title={state === "back" ? text.parcelIsBack(number) : text.parcelIsLost(number)}
      {...(can("orders.fulfil") && {
        action: {
          label: text.sendAgain,
          icon: <PackageCheck aria-hidden />,
          onAction: async () => {
            await call("orders.send_again", { id, parcel: number });
            toast.success(text.waitsAgain(nameOf(order)));
          },
        },
      })}
    >
      <p>{text.strandedWhy}</p>
      {canCancel && (
        <div className="-ms-3 mt-1">
          <Button
            label={isAll ? text.cancel : text.cancelParcel}
            variant="quiet"
            onAction={() => setIsCancelling(true)}
          />
        </div>
      )}
      {isCancelling &&
        (isAll ? (
          <Cancel order={order} onClose={close} />
        ) : (
          <Return order={order} from={parcel} onClose={close} />
        ))}
    </NextStep>
  );
}
