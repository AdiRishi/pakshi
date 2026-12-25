import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { Button } from "../../components/button.tsx";
import { Empty, Loading, LoadFailed, Notice } from "../../components/states.tsx";
import { Page } from "../../layout/page.tsx";
import { useMoney } from "../../money/words.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useSite, type Site } from "../../shell/site.ts";
import { useCountryName } from "../countries.ts";
import type { Delivery } from "../data.ts";
import { DeliveryForm } from "./delivery-form.tsx";
import { PriceTabs } from "./tabs.tsx";

export function DeliveriesPage() {
  const { shop } = useSite();
  return shop ? <Deliveries shop={shop} /> : <NotFound />;
}

function Deliveries({ shop }: { shop: NonNullable<Site["shop"]> }) {
  const { t, i18n } = useTranslation();
  const countryName = useCountryName();
  const query = useQuery(ask("shop.deliveries", {}));
  const [open, setOpen] = useState<Delivery | "new">();
  const list = new Intl.ListFormat(i18n.language);
  const deliveries = query.data ?? [];
  const missing = shop.deliverTo.filter((country) =>
    deliveries.every(({ countries }) => !countries.includes(country)),
  );
  return (
    <Page
      title={t("menu.deliveries")}
      width="text"
      actions={
        <Button variant="primary" icon={<Plus aria-hidden />} onClick={() => setOpen("new")}>
          {t("deliveries.add")}
        </Button>
      }
    >
      <PriceTabs />
      {query.isPending && <Loading rows={3} />}
      {query.isLoadingError && <LoadFailed error={query.error} retry={() => query.refetch()} />}
      {query.data?.length === 0 && (
        <Empty title={t("deliveries.none")} help={t("deliveries.noneHelp")} />
      )}
      {deliveries.length > 0 && (
        <>
          {missing.length > 0 && (
            <div className="mb-5">
              <Notice tone="attention">
                {t("deliveries.missing", { countries: list.format(missing.map(countryName)) })}
              </Notice>
            </div>
          )}
          <ul className="divide-line border-line divide-y border-y">
            {deliveries.map((delivery) => (
              <li key={delivery.id}>
                <Row delivery={delivery} onOpen={() => setOpen(delivery)} />
              </li>
            ))}
          </ul>
        </>
      )}
      {open && (
        <DeliveryForm
          shop={shop}
          {...(open !== "new" && { delivery: open })}
          onClose={() => setOpen(undefined)}
        />
      )}
    </Page>
  );
}

function Row({ delivery, onOpen }: { delivery: Delivery; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const countryName = useCountryName();
  const { languages } = useSite();
  const { name, countries, collects, price, freeFrom } = delivery;
  const where = collects
    ? t("deliveries.collected")
    : new Intl.ListFormat(i18n.language).format(countries.map(countryName));
  return (
    <button
      type="button"
      onClick={onOpen}
      className="hover:bg-wash flex w-full items-center gap-4 rounded-lg px-2 py-3.5 text-left -outline-offset-2"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold wrap-anywhere">{name[languages[0]]}</span>
        <span className="text-muted block text-pretty">{where}</span>
      </span>
      <span className="shrink-0 text-right">
        {price.$money[0] ? money(price) : t("deliveries.free")}
        {freeFrom && (
          <span className="text-muted block text-sm">
            {t("deliveries.freeFrom", { amount: money(freeFrom) })}
          </span>
        )}
      </span>
      <ChevronRight aria-hidden className="text-control size-4.5 shrink-0" />
    </button>
  );
}
