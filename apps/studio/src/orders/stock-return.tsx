import type { StaffOrder as Order } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api, can, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { toasts } from "../components/toasts.tsx";
import { useSession } from "../session.ts";
import { Notice } from "./delivery-problem.tsx";
import { moduleName, stockProblem } from "./refunds.ts";

/** Goods from a cancelled or returned order, until they are back in stock. */
export function StockReturn({ order }: { order: Order }) {
  const { t } = useTranslation();
  const session = useSession();
  const client = useQueryClient();
  const { orderId, terms } = order;
  const restock = useMutation({
    mutationFn: () => api.orders("restock", { orderId }),
    onSuccess: ({ started }) =>
      toasts.add({ title: t(started ? "orders.stock.started" : "payments.delivery.running") }),
    onError: (error) => toasts.add({ title: describeError(t, error) }),
    onSettled: () =>
      Promise.all(
        ["orders", "commerce"].map((key) => client.invalidateQueries({ queryKey: [key] })),
      ),
  });
  const canRetry = can(session, "orders.manage");
  switch (stockProblem(order, session.modules)) {
    case null:
      return null;
    case "waiting":
      return (
        <Notice
          title={t("orders.stock.waiting", { module: moduleName(terms.stockedBy ?? "") })}
          help={t(
            order.stockReturn === "failed"
              ? "orders.stock.waitingRetry"
              : "orders.stock.waitingHelp",
          )}
        />
      );
    case "failed":
      return (
        <Notice
          title={t("orders.stock.failed")}
          help={t(canRetry ? "orders.stock.failedHelp" : "orders.stock.noAccess")}
        >
          {canRetry && (
            <Button pending={restock.isPending} onClick={() => restock.mutate()}>
              {t("payments.delivery.again")}
            </Button>
          )}
        </Notice>
      );
    case "pending":
      return <p className="bg-mist rounded-xl p-4 text-pretty">{t("orders.stock.pending")}</p>;
  }
}
