import { useMutation } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "../../api.ts";
import { Button } from "../../components/button.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import type { ListedOrder } from "../data.ts";
import { Slips } from "./slips.tsx";

/** Prints what goes into each of these parcels. */
export function PrintSlips({ orders }: { orders: readonly Pick<ListedOrder, "id">[] }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const print = useMutation({
    mutationFn: () => api.call("orders.slips", { orders: orders.map(({ id }) => id) }),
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
      {print.data && <Slips slips={print.data} onDone={print.reset} />}
    </>
  );
}
