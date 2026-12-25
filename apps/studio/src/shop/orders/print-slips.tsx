import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { Button } from "../../components/button.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import type { OrderLine } from "../data.ts";
import { Slips } from "./slip.tsx";

/** Prints what goes into each of these parcels. */
export function PrintSlips({ orders }: { orders: readonly Pick<OrderLine, "id">[] }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const print = useMutation({
    mutationFn: () => Promise.all(orders.map(({ id }) => client.query(ask("shop.order", { id })))),
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <>
      <Button
        icon={<Printer aria-hidden />}
        pending={print.isPending}
        onClick={() => print.mutate()}
      >
        {t("orders.printSlips", { count: orders.length })}
      </Button>
      {print.data && <Slips orders={print.data} onDone={print.reset} />}
    </>
  );
}
