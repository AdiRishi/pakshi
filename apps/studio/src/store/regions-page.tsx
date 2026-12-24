import type { CommerceOverview as Overview, ShippingRule, TaxRule } from "@pakshi/staff";
import { Pencil, Plus, Store, Truck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { Empty } from "../components/states.tsx";
import { displayName } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { currencyName, formatMoney } from "../money.ts";
import { countryName, marketName, regionKey, regionsOf, type RegionRules } from "./catalogue.ts";
import { ShippingDialog } from "./shipping-dialog.tsx";
import { StorePage } from "./store-page.tsx";
import { TaxDialog } from "./tax-dialog.tsx";

export function RegionsPage() {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  return (
    <StorePage
      section="regions"
      action={(overview) => (
        <>
          <Button variant="primary" icon={<Plus aria-hidden />} onClick={() => setAdding(true)}>
            {t("store.region.add")}
          </Button>
          {adding && (
            <TaxDialog
              overview={overview}
              region={undefined}
              tax={undefined}
              onClose={() => setAdding(false)}
            />
          )}
        </>
      )}
    >
      {(overview) => {
        const regions = regionsOf(overview);
        if (!regions.length) {
          return <Empty title={t("store.region.none")} help={t("store.region.noneHelp")} />;
        }
        return (
          <ul className="divide-line mt-2 divide-y px-5 lg:px-8">
            {regions.map((region) => (
              <li key={regionKey(region)} className="py-7">
                <RegionDetails overview={overview} region={region} />
              </li>
            ))}
          </ul>
        );
      }}
    </StorePage>
  );
}

type RegionPanel = { kind: "tax" } | { kind: "shipping"; id: string | undefined };

function RegionDetails({ overview, region }: { overview: Overview; region: RegionRules }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const [panel, setPanel] = useState<RegionPanel>();
  const { market, currency, tax, shipping } = region;
  const name = marketName(market);
  const close = () => setPanel(undefined);

  return (
    <section>
      <h2 className="text-lg">{name}</h2>
      <p className="text-muted first-letter:uppercase">{currencyName(currency, locale)}</p>

      <div className="mt-4 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3>{t("store.tax.title")}</h3>
          {tax ? (
            <TaxSentence tax={tax} />
          ) : (
            <p className="text-beak-ink mt-0.5 text-pretty">{t("store.tax.missing")}</p>
          )}
        </div>
        {tax ? (
          <IconButton
            label={t("store.tax.editNamed", { region: name })}
            onClick={() => setPanel({ kind: "tax" })}
          >
            <Pencil aria-hidden />
          </IconButton>
        ) : (
          <Button onClick={() => setPanel({ kind: "tax" })}>{t("store.tax.set")}</Button>
        )}
      </div>

      <h3 className="mt-5">{t("store.shipping.title")}</h3>
      {shipping.length > 0 ? (
        <ul className="mt-1">
          {shipping.map((method) => (
            <li key={method.id}>
              <Method
                method={method}
                onEdit={() => setPanel({ kind: "shipping", id: method.id })}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-beak-ink mt-0.5 text-pretty">{t("store.shipping.none")}</p>
      )}
      <div className="mt-3">
        <Button
          icon={<Plus aria-hidden />}
          onClick={() => setPanel({ kind: "shipping", id: undefined })}
        >
          {t("store.shipping.add")}
        </Button>
      </div>

      {panel?.kind === "tax" && (
        <TaxDialog overview={overview} region={region} tax={tax} onClose={close} />
      )}
      {panel?.kind === "shipping" && (
        <ShippingDialog
          region={region}
          method={shipping.find(({ id }) => id === panel.id)}
          onClose={close}
        />
      )}
    </section>
  );
}

function TaxSentence({ tax }: { tax: TaxRule }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const country = countryName(tax.country, locale);
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 });
  const rates = Object.entries(tax.rates);
  const rate = new Intl.ListFormat(locale, { type: "disjunction" }).format(
    rates.map(([taxClass, rateBps]) => {
      const amount = percent.format(rateBps / 10_000);
      return rates.length === 1 ? amount : `${amount} (${displayName(taxClass)})`;
    }),
  );
  return (
    <p className="text-muted mt-0.5 max-w-prose text-pretty">
      {rates.every(([, rateBps]) => rateBps === 0)
        ? t("store.tax.zero", { country })
        : `${t(`store.tax.sentence.${tax.mode}`, { rate, country })} ${t(
            tax.taxShipping ? "store.tax.withShipping" : "store.tax.withoutShipping",
          )}`}
    </p>
  );
}

function Method({ method, onEdit }: { method: ShippingRule; onEdit: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { kind, label, amount, freeAbove, currency, active } = method;
  const Icon = kind === "collection" ? Store : Truck;
  return (
    <button
      type="button"
      onClick={onEdit}
      className="hover:bg-mist -mx-3 flex w-[calc(100%+1.5rem)] items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150"
    >
      <Icon aria-hidden className="text-muted mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium wrap-anywhere">{label}</span>
        <span className="text-muted">
          {t(`store.shipping.${kind}`)}
          {!active && `, ${t("store.shipping.off")}`}
        </span>
      </span>
      <span className="text-right tabular-nums">
        <span className="block">
          {amount ? formatMoney(amount, currency, locale) : t("store.shipping.free")}
        </span>
        {amount > 0 && freeAbove !== undefined && (
          <span className="text-muted">
            {t("store.shipping.freeFrom", { amount: formatMoney(freeAbove, currency, locale) })}
          </span>
        )}
      </span>
    </button>
  );
}
