import type { BalanceChange } from "@pakshi/staff";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { Loading, LoadFailed } from "../components/states.tsx";
import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";

interface ChangesProps {
  query: UseQueryResult<readonly BalanceChange[]>;
  format: (delta: number) => string;
}

/** Every movement of a stock count or a gift card balance, including holds during checkout. */
export function Changes({ query, format }: ChangesProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  if (!query.data) {
    return (
      <div className="border-line -mx-6 mt-6 border-t">
        {query.isError ? (
          <LoadFailed error={query.error} retry={() => query.refetch()} />
        ) : (
          <Loading rows={2} />
        )}
      </div>
    );
  }
  if (!query.data.length) return null;
  return (
    <section className="border-line mt-6 border-t pt-5">
      <h3>{t("store.history")}</h3>
      <ul
        // A list that scrolls by itself needs to be reachable without a pointer.
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        aria-label={t("store.history")}
        className="mt-2 grid max-h-56 gap-3 overflow-y-auto"
      >
        {query.data.map(({ kind, reason, delta, heldDelta, createdAt }, index) => (
          <li key={index} className="flex items-baseline gap-4">
            <span className="min-w-0 flex-1">
              <span className="block wrap-anywhere">{reason ?? t(`store.change.${kind}`)}</span>
              <time dateTime={new Date(createdAt).toISOString()} className="text-muted">
                {formatMoment(createdAt, locale, "medium")}
              </time>
            </span>
            <span className={delta ? "font-medium tabular-nums" : "text-muted tabular-nums"}>
              {delta
                ? format(delta)
                : heldDelta
                  ? t("store.heldChange", { amount: format(heldDelta) })
                  : format(0)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
