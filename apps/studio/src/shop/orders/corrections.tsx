import { Link } from "@tanstack/react-router";
import { Banknote, CircleX, Undo2, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, buttonClass } from "../../components/button.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import { useMe } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { CancelOrder } from "./cancel-order.tsx";
import { leftIn } from "./parts.ts";
import { TakeBack } from "./take-back.tsx";
import { useStep } from "./use-step.ts";

/** What seldom happens, and then somebody has to find it. */
export function Corrections({ order }: { order: Order }) {
  const { t } = useTranslation();
  const { areas } = useMe();
  const [open, setOpen] = useState<"take back" | "cancel">();
  const close = () => setOpen(undefined);
  const { status, payment, sentAt } = order;
  const hasMoney = areas.includes("money");
  // What was cancelled before it was sent never left.
  const canComeBack = leftIn(order).length > 0 && (status !== "cancelled" || sentAt !== null);
  return (
    <div className="border-line grid justify-items-start gap-1 border-t pt-4">
      {status !== "paid" && status !== "cancelled" && <NotYet order={order} status={status} />}
      {canComeBack && (
        <Button variant="quiet" icon={<Undo2 aria-hidden />} onClick={() => setOpen("take back")}>
          {t("takeBack.action")}
        </Button>
      )}
      {hasMoney && (
        <Link
          to="/payments/$id"
          params={{ id: payment }}
          className={buttonClass({ variant: "quiet" })}
        >
          <Banknote aria-hidden />
          {t("orders.seePayment")}
        </Link>
      )}
      {hasMoney && status !== "cancelled" && (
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
function NotYet({
  order: { id },
  status,
}: {
  order: Order;
  status: "ready" | "sent" | "collected";
}) {
  const { t } = useTranslation();
  const explain = useExplain();
  const undo = useStep("shop.mark_not_sent", () => toasts.add({ title: t("orders.waitsAgain") }));
  return (
    <Button
      variant="quiet"
      icon={<RotateCcw aria-hidden />}
      pending={undo.isPending}
      onClick={() =>
        undo.mutate(
          { id },
          { onError: (error) => toasts.add({ type: "error", title: explain(error) }) },
        )
      }
    >
      {t(`orders.not.${status}`)}
    </Button>
  );
}
