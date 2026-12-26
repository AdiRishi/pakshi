import { Link } from "@tanstack/react-router";
import { Banknote, CircleX, Undo2, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Question } from "../../api.ts";
import { Button, buttonClass } from "../../components/button.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { useShopCall } from "../use-shop-call.ts";
import { CancelOrder } from "./cancel-order.tsx";
import { TakeBack } from "./take-back.tsx";

/** What seldom happens, and then somebody has to find it. */
export function Corrections({ order }: { order: Order }) {
  const { t } = useTranslation();
  const can = useCan();
  const [open, setOpen] = useState<"take back" | "cancel">();
  const close = () => setOpen(undefined);
  const { status, payment, canComeBack } = order;
  return (
    <div className="border-line grid justify-items-start gap-1 border-t pt-4">
      {(status === "ready" || status === "sent" || status === "collected") &&
        can("orders.fulfil") && <StepBack id={order.id} from={status} />}
      {canComeBack !== "none" && can("orders.edit") && (
        <Button variant="quiet" icon={<Undo2 aria-hidden />} onClick={() => setOpen("take back")}>
          {t("takeBack.action")}
        </Button>
      )}
      {payment !== null && can("payments.read") && (
        <Link
          to="/payments/$id"
          params={{ id: payment }}
          className={buttonClass({ variant: "quiet" })}
        >
          <Banknote aria-hidden />
          {t("orders.seePayment")}
        </Link>
      )}
      {can("payments.refund") && order.paidAt !== null && status !== "cancelled" && (
        <Button variant="quiet" icon={<CircleX aria-hidden />} onClick={() => setOpen("cancel")}>
          {t("orders.cancel")}
        </Button>
      )}
      {open === "take back" && <TakeBack order={order} onClose={close} />}
      {open === "cancel" && <CancelOrder order={order} onClose={close} />}
    </div>
  );
}

/** Takes the last step back. The buyer hears nothing, so nothing is asked before. */
function StepBack({ id, from }: Question<"orders.step_back">) {
  const { t } = useTranslation();
  const undo = useShopCall(
    "orders.step_back",
    () => toasts.add({ title: t("orders.waitsAgain") }),
    {
      isOnPage: true,
    },
  );
  return (
    <Button
      variant="quiet"
      icon={<RotateCcw aria-hidden />}
      pending={undo.isPending}
      onClick={() => undo.mutate({ id, from })}
    >
      {t(`orders.not.${from}`)}
    </Button>
  );
}
