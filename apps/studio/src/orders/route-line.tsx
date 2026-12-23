import type { StaffOrder as Order } from "@pakshi/staff";
import clsx from "clsx";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { stopsFor, stopsReached } from "./workflow.ts";

/** The stops between the shop and the customer, with the ones already made filled in. */
export function RouteLine({ order }: { order: Order }) {
  const { t } = useTranslation();
  const { kind } = order.terms.delivery;
  const stops = stopsFor(kind);
  const reached = stopsReached(order.status, kind);
  return (
    <ol aria-label={t("orders.progress")} className="flex">
      {stops.map((stop, index) => {
        const done = index < reached;
        const first = index === 0;
        const last = index === stops.length - 1;
        return (
          <li
            key={stop}
            aria-current={index === reached - 1 ? "step" : undefined}
            className={clsx("min-w-0", last ? "flex-none" : "flex-1")}
          >
            <span aria-hidden className="flex items-center">
              <span
                className={clsx(
                  "grid size-5 shrink-0 place-items-center rounded-full transition-colors duration-200",
                  done ? "bg-mint-ink text-white" : "ring-control/60 ring-[1.5px] ring-inset",
                )}
              >
                {done && <Check strokeWidth={3} className="size-3" />}
              </span>
              {!last && (
                <span
                  className={clsx(
                    "mx-1.5 h-0.5 flex-1 rounded-full transition-colors duration-200",
                    index < reached - 1 ? "bg-mint-ink" : "bg-line",
                  )}
                />
              )}
            </span>
            <span
              className={clsx(
                "mt-1.5 block truncate pr-2",
                index === reached - 1 ? "font-medium" : "text-muted",
                last && !first && "pr-0",
              )}
            >
              {t(`orders.stop.${stop}`)}
              {done && <span className="sr-only">, {t("orders.stopDone")}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
