import { FormDialog, toast, useForm } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useWhoGivesBack } from "../../money/refund-amount.tsx";
import { SecondStep } from "../../money/second-step.tsx";
import { words as ofMoney } from "../../money/words.ts";
import type { Order } from "../data.ts";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

interface CancelProps {
  order: Order;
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
  const whoGivesBack = useWhoGivesBack();
  const call = useOrderCall();
  const { id, buyer, payBy, isReleased, payment, lines } = order;
  const hasMoney = isReleased && payment !== null;
  const isHere = lines.some(({ toSend, stranded }) => toSend + stranded > 0);
  const isWithBuyer = lines.some(({ withBuyer }) => withBuyer > 0);
  const prepared = useQuery({
    ...ask("money.prepare_refund", { payment: payment ?? "", left: null }),
    enabled: hasMoney,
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
  const left = prepared.data?.left;
  const goesBack = left !== undefined && left.$money[0] > 0;
  // Nobody agrees to a refund before the amount stands there.
  if (hasMoney && prepared.isPending) return null;
  const happens = [
    goesBack && ofPayments.goesTo(money(left), buyer.name),
    goesBack && prepared.data && whoGivesBack(prepared.data),
    payBy === "cash" ? !hasMoney && text.cancelCash : !isReleased && text.cancelUnpaid,
    isHere && (isWithBuyer ? text.cancelRestocksRest : text.cancelRestocks),
    isWithBuyer && text.cancelSent,
  ];
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.cancelTitle(name)}
      submit={goesBack ? text.refundAndCancel : text.cancelConfirm}
      needsPerson={{ kind: "refund", consequence: happens.filter(Boolean).join(" ") }}
    >
      {null}
    </FormDialog>
  );
}
