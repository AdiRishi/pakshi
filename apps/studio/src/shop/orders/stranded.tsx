import { Button, NextStep, toast } from "@repo/ui";
import { PackageCheck } from "lucide-react";
import { useState } from "react";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { Cancel } from "./cancel.tsx";
import { isUndecided, type Parcel } from "./parcel-list.tsx";
import { Return } from "./return.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

/** The parcels that didn't arrive, for somebody to decide what happens with their things. */
export const Stranded = ({ order }: { order: Order }) =>
  order.status !== "cancelled" &&
  order.parcels
    .filter(isUndecided)
    .map((parcel) => <Decide key={parcel.id} order={order} parcel={parcel} />);

function Decide({ order, parcel }: { order: Order; parcel: Parcel }) {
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
