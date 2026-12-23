import type { StaffOrder as Order, OrderStatus } from "@pakshi/staff";
import clsx from "clsx";
import { useTranslation } from "react-i18next";

import { stopsFor, stopsReached } from "./workflow.ts";

interface StatusMarkProps {
  status: OrderStatus;
  delivery: Order["terms"]["delivery"]["kind"];
}

/** The ring fills as the order moves towards the customer. */
export function StatusMark({ status, delivery }: StatusMarkProps) {
  const { t } = useTranslation();
  const last = stopsFor(delivery).length - 1;
  const progress = Math.max(0, stopsReached(status, delivery) - 1) / last;
  const cancelled = status === "cancelled";
  const returned = status === "returned" || status === "partiallyReturned";
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className={clsx(
          "size-4 shrink-0",
          status === "placed" ? "text-beak" : cancelled ? "text-control" : "text-mint-ink",
        )}
      >
        <circle
          cx="8"
          cy="8"
          r="6.25"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray={returned ? "2.5 2.4" : undefined}
        />
        {cancelled ? (
          <path d="M5.5 8h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        ) : (
          !returned &&
          progress > 0 && (
            <circle
              cx="8"
              cy="8"
              r="2"
              fill="none"
              stroke="currentColor"
              strokeWidth="4"
              pathLength="1"
              strokeDasharray={`${progress} 1`}
              transform="rotate(-90 8 8)"
            />
          )
        )}
        {returned && (
          <path
            d="M10.5 8h-5m2-2-2 2 2 2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
      {t(`orders.status.${status === "packed" && delivery === "collection" ? "ready" : status}`)}
    </span>
  );
}
