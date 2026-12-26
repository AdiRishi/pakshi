import { nameOfThing, dayText } from "@repo/definition/values";
import { type WireMoney } from "@repo/definition/wire";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import * as z from "zod/mini";

import { api, ask, type Answer } from "../../api.ts";
import { Segments } from "../../components/choices.tsx";
import { DownloadButton } from "../../components/download-button.tsx";
import { Empty, Loading, LoadFailed } from "../../components/states.tsx";
import { useWords } from "../../i18n/words.ts";
import { Page, Section } from "../../layout/page.tsx";
import { useMoney } from "../../money/names.ts";
import { words as ofMoney } from "../../money/words.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { useClock } from "../../shell/site.ts";
import { OrderTabs } from "../orders/tabs.tsx";
import { words as orderWords } from "../orders/words.ts";
import { periodOf, times } from "./times.ts";

const route = getRouteApi("/studio/shop/sales");
const Time = z.catch(z.enum(times), "week");

/** What was sold in some days, and the same as a file. */
export function SalesPage() {
  const { t } = useTranslation();
  const clock = useClock();
  const navigate = useNavigate();
  const time = Time.parse(route.useSearch().time);
  const { now, before, days } = periodOf(time, clock);
  const sales = useQuery({ ...ask("shop.sales", now), placeholderData: keepPreviousData });
  const earlier = useQuery(ask("shop.sales", before));
  return (
    <Page
      title={t("sales.title")}
      actions={<DownloadButton make={() => api.call("shop.export_orders", now)} />}
    >
      <OrderTabs />
      <Segments
        label={t("sales.when")}
        value={time}
        onChange={(next) => {
          navigate({ to: "/shop/sales", search: { time: next }, replace: true }).catch(reportError);
        }}
        options={times.map((value) => ({ value, label: t(`sales.times.${value}`) }))}
      />
      <p className="text-muted-foreground mt-2 mb-6">
        {[...new Set([days.first, days.last])].map((day) => dayText(day, clock.locale)).join(" – ")}
      </p>
      {sales.isPending && <Loading rows={4} />}
      {sales.isLoadingError && <LoadFailed error={sales.error} retry={() => sales.refetch()} />}
      {sales.data &&
        (sales.data.orders ? (
          <Numbers sales={sales.data} earlier={earlier.data} />
        ) : (
          <Empty title={t("sales.none")} />
        ))}
    </Page>
  );
}

type SoldThings = Answer<"shop.sales">;

function Numbers({ sales, earlier }: { sales: SoldThings; earlier: SoldThings | undefined }) {
  const { t } = useTranslation();
  const names = usePageNames();
  const ofPayments = useWords(ofMoney);
  const ofOrders = useWords(orderWords);
  const money = useMoney();
  const amount = (label: string, of: (sold: SoldThings) => WireMoney) => (
    <Figure label={label} before={earlier && money(of(earlier))}>
      {money(of(sales))}
    </Figure>
  );
  return (
    <>
      <dl className="mb-10 grid grid-cols-2 gap-x-8 gap-y-6 lg:grid-cols-4">
        <Figure label={names.orders} before={earlier && String(earlier.orders)}>
          {sales.orders}
        </Figure>
        {amount(t("sales.total"), ({ total }) => total)}
        {amount(t("sales.delivery"), ({ delivery }) => delivery)}
        {amount(t("sales.refunded"), ({ refunded }) => refunded)}
      </dl>
      <Section title={t("sales.things")}>
        <table aria-label={t("sales.things")} className="w-full max-w-[44rem] border-collapse">
          <thead>
            <tr className="border-line text-muted-foreground border-b text-sm">
              <th className="py-1.5 pr-5 text-left font-normal">{ofOrders.items}</th>
              <th className="py-1.5 pr-5 text-right font-normal">{t("sales.quantity")}</th>
              <th className="py-1.5 text-right font-normal">{ofPayments.amount}</th>
            </tr>
          </thead>
          <tbody>
            {sales.things.map((thing) => (
              <tr key={thing.variant} className="border-line border-b">
                <td className="py-2.5 pr-5 wrap-anywhere">{nameOfThing(thing)}</td>
                <td className="py-2.5 pr-5 text-right">{thing.quantity}</td>
                <td className="py-2.5 text-right">{money(thing.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </>
  );
}

const Figure = ({
  label,
  before,
  children,
}: {
  label: string;
  before: string | undefined;
  children: ReactNode;
}) => {
  const { t } = useTranslation();
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold lg:text-2xl">{children}</dd>
      {before !== undefined && (
        <dd className="text-muted-foreground text-sm">{t("sales.before", { value: before })}</dd>
      )}
    </div>
  );
};
