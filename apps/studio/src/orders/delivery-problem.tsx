import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { Button } from "../components/button.tsx";
import { useSession } from "../session.ts";
import { useDelivery } from "./data.ts";
import type { Sale } from "./refunds.ts";

export function Notice({
  title,
  help,
  children,
}: {
  title: string;
  help: string;
  children: ReactNode;
}) {
  return (
    <section className="bg-beak-wash flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl p-4">
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="text-beak-ink text-sm">{title}</h2>
        <p className="mt-1 text-pretty">{help}</p>
      </div>
      {children}
    </section>
  );
}

/** A sale that the Runtime gave up on waits here, because nobody looks for it under Activity. */
export function DeliveryProblem({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  const canRetry = can(useSession(), "payments.refund");
  const delivery = useDelivery(sale.checkoutId);
  if (sale.delivery !== "failed") return null;
  return (
    <Notice
      title={t("payments.delivery.failed")}
      help={t(canRetry ? "payments.delivery.help" : "payments.delivery.noAccess")}
    >
      {canRetry && (
        <Button pending={delivery.isPending} onClick={() => delivery.mutate()}>
          {t("payments.delivery.again")}
        </Button>
      )}
    </Notice>
  );
}
