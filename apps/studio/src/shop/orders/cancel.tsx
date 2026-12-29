import { Dialog, FormDialog, Loaded, toast, useForm } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { SecondStep } from "../../money/second-step.tsx";
import { words as ofMoney } from "../../money/words.ts";
import type { Order } from "../data.ts";
import { mayNeedManualRefund } from "./returns/options.ts";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

interface CancelProps {
  order: Pick<Order, "id" | "number" | "buyer" | "payBy" | "isReleased" | "lines">;
  onClose: () => void;
}

/** Ends an order, and gives back all that is left of its money. */
export const Cancel = (props: CancelProps) => (
  <SecondStep onClose={props.onClose}>
    <AskCancel {...props} />
  </SecondStep>
);

function AskCancel({ order, onClose }: CancelProps) {
  const text = useWords(words);
  const ofPayments = useWords(ofMoney);
  const money = useMoney();
  const call = useOrderCall();
  const { id, buyer, payBy, isReleased, lines } = order;
  const isHere = lines.some(({ toSend, stranded }) => toSend + stranded > 0);
  const isWithBuyer = lines.some(({ withBuyer }) => withBuyer > 0);
  const prepared = useQuery({
    ...ask("orders.prepare_cancel", { id }),
    gcTime: 0,
    staleTime: 0,
  });
  const name = nameOf(order);
  const form = useForm({
    saved: {},
    save: async () => {
      await call("orders.cancel", { id });
      toast.success(text.isCancelled(name));
      onClose();
    },
  });
  const dialog = {
    isOpen: true,
    onOpenChange: (isOpen: boolean) => {
      if (!isOpen) onClose();
    },
    title: text.cancelTitle(name),
  };
  if (!prepared.data)
    return (
      <Dialog {...dialog}>
        <Loaded from={prepared}>{() => null}</Loaded>
      </Dialog>
    );
  const { left } = prepared.data;
  const goesBack = left.$money[0] > 0;
  const happens = [
    goesBack && ofPayments.goesTo(money(left), buyer.name),
    goesBack &&
      mayNeedManualRefund(prepared.data) &&
      text.checkPayments(ofPayments.refundState.by_hand),
    payBy === "cash" ? !goesBack && text.cancelCash : !isReleased && text.cancelUnpaid,
    isHere && (isWithBuyer ? text.cancelRestocksRest : text.cancelRestocks),
    isWithBuyer && text.cancelSent,
  ];
  return (
    <FormDialog
      {...dialog}
      form={form}
      submit={goesBack ? text.refundAndCancel : text.cancelConfirm}
      needsPerson={{ kind: "refund", consequence: happens.filter(Boolean).join(" ") }}
    >
      {null}
    </FormDialog>
  );
}
