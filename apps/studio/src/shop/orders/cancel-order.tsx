import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { FormDialog } from "../../components/dialog.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useWhoGivesBack } from "../../money/refund-amount.tsx";
import { SecondStep } from "../../money/second-step.tsx";
import { words as ofMoney } from "../../money/words.ts";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { useShopCall } from "../use-shop-call.ts";

interface CancelOrderProps {
  order: Order;
  onClose: () => void;
}

/** Gives everything back that is left of an order, and says before that what happens. */
export const CancelOrder = (props: CancelOrderProps) => (
  <SecondStep onClose={props.onClose}>
    <AskCancel {...props} />
  </SecondStep>
);

function AskCancel({ order, onClose }: CancelOrderProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const ofPayments = useWords(ofMoney);
  const money = useMoney();
  const describe = useThings();
  const { id, number, buyer, payment, sentAt } = order;
  const prepared = useQuery(ask("money.prepare_refund", { payment: payment ?? "", left: null }));
  const cancel = useShopCall("orders.cancel", () => {
    toasts.add({ title: t("orders.isCancelled", { number }) });
    onClose();
  });
  const left = prepared.data?.left;
  const whoGivesBack = useWhoGivesBack();
  const things = describe(order.things);
  const error = cancel.error ?? prepared.error;
  return (
    <FormDialog
      title={t("orders.cancelTitle", { number })}
      description={
        <>
          {left && left.$money[0] > 0 && <>{ofPayments.goesTo(money(left), buyer.name)} </>}
          {sentAt === null
            ? t("orders.cancelRestocks", { things })
            : t("orders.cancelSent", { things })}{" "}
          {prepared.data && whoGivesBack(prepared.data)}
        </>
      }
      action={t("orders.cancel")}
      dismiss={t("orders.keep")}
      danger
      pending={cancel.isPending || prepared.isPending}
      problem={error ? explain(error) : undefined}
      onClose={onClose}
      onSubmit={() => cancel.mutate({ id })}
    />
  );
}
