import type { Discount } from "@pakshi/staff";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useClock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { Mark, type Tone } from "../components/mark.tsx";
import { Empty } from "../components/states.tsx";
import { formatMoment, isPast } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { formatMoney } from "../money.ts";
import { mainRegion, regionKey, regionName, regionsOf } from "./catalogue.ts";
import { DiscountDialog } from "./discount-dialog.tsx";
import { StorePage } from "./store-page.tsx";

const keyOf = (discount: Discount) => JSON.stringify([regionKey(discount), discount.code]);

export function DiscountsPage() {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string>();
  return (
    <StorePage
      section="discounts"
      download="discounts"
      action={(overview) => {
        const first = mainRegion(overview);
        if (!first) return null;
        return (
          <>
            <Button variant="primary" icon={<Plus aria-hidden />} onClick={() => setAdding(true)}>
              {t("store.discount.add")}
            </Button>
            {adding && (
              <DiscountDialog
                overview={overview}
                region={first}
                discount={undefined}
                onClose={() => setAdding(false)}
              />
            )}
          </>
        );
      }}
    >
      {(overview) => {
        const { discounts } = overview;
        if (!regionsOf(overview).length) {
          return <Empty title={t("store.region.none")} help={t("store.discount.needsRegion")} />;
        }
        if (!discounts.length) {
          return <Empty title={t("store.discount.none")} help={t("store.discount.noneHelp")} />;
        }
        const edited = discounts.find((discount) => keyOf(discount) === editing);
        return (
          <>
            <ul className="mt-3 px-2 lg:px-5">
              {discounts.map((discount) => (
                <li key={keyOf(discount)}>
                  <DiscountRow discount={discount} onEdit={() => setEditing(keyOf(discount))} />
                </li>
              ))}
            </ul>
            {edited && (
              <DiscountDialog
                overview={overview}
                region={edited}
                discount={edited}
                onClose={() => setEditing(undefined)}
              />
            )}
          </>
        );
      }}
    </StorePage>
  );
}

type Timing = "live" | "scheduled" | "ended" | "off";

const tones: Record<Timing, Tone> = {
  live: "good",
  scheduled: "attention",
  ended: "off",
  off: "off",
};

function timingOf({ active, startsAt, endsAt }: Discount): Timing {
  if (!active) return "off";
  if (endsAt !== undefined && isPast(endsAt)) return "ended";
  return startsAt !== undefined && !isPast(startsAt) ? "scheduled" : "live";
}

function DiscountRow({ discount, onEdit }: { discount: Discount; onEdit: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const clock = useClock();
  const { code, label, currency, benefit, minimumSubtotal, startsAt, endsAt } = discount;
  const timing = timingOf(discount);
  const value =
    benefit.kind === "percent"
      ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(
          benefit.basisPoints / 10_000,
        )
      : formatMoney(benefit.amount, currency, locale);

  function when() {
    if (timing === "scheduled" && startsAt !== undefined)
      return t("store.discount.starts", { when: formatMoment(startsAt, clock, "medium") });
    if (timing === "live" && endsAt !== undefined)
      return t("store.discount.ends", { when: formatMoment(endsAt, clock, "medium") });
    return t(`store.discount.timing.${timing}`);
  }

  return (
    <button
      type="button"
      onClick={onEdit}
      className="hover:bg-mist grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-lg px-3 py-3 text-left transition-colors duration-150 sm:grid-cols-[minmax(0,1fr)_15rem_7rem]"
    >
      <span className="min-w-0">
        <span className="block truncate text-base font-medium">{code}</span>
        <span className="text-muted block truncate">{label}</span>
      </span>
      <span className="text-muted max-sm:order-last max-sm:col-span-2 sm:pt-0.5">
        <Mark tone={tones[timing]}>{when()}</Mark>
        <span className="block">{regionName(discount)}</span>
      </span>
      <span className="text-right tabular-nums">
        <span className="block text-base font-medium">{t("store.discount.off", { value })}</span>
        {minimumSubtotal > 0 && (
          <span className="text-muted">
            {t("store.discount.from", { amount: formatMoney(minimumSubtotal, currency, locale) })}
          </span>
        )}
      </span>
    </button>
  );
}
