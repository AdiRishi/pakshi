import { nameOfThing } from "@repo/definition/values";
import { download, Empty, Figure, Figures, Loaded, Section, useFormat } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";

import { api, ask, type Answer } from "../../api.ts";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { ChooseTime } from "../../reports/choose-time.tsx";
import { MoneyChart, useChange } from "../../reports/money-chart.tsx";
import { NumbersTable } from "../../reports/numbers-table.tsx";
import { timeOf, type ReportTime } from "../../reports/times.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { useClock } from "../../shell/site.ts";
import { OrderTabs } from "../orders/tabs.tsx";
import { words } from "./words.ts";

type Sold = Answer<"shop.sales">;

const { useSearch } = getRouteApi("/studio/shop/sales");

/** What was sold in some days, over time and beside the time before, and the orders as a file. */
export function SalesPage() {
  const text = useWords(words);
  const navigate = useNavigate();
  const address = useSearch();
  const time = timeOf(address, useClock(), useNow());
  const { from, until } = time.now;
  const sales = useQuery({
    ...ask("shop.sales", { from, until }),
    placeholderData: keepPreviousData,
  });
  return (
    <Page
      title={text.title}
      tabs={<OrderTabs />}
      actions={[
        {
          label: text.download,
          icon: <Download aria-hidden />,
          onAction: async () => {
            const file = await api.call("shop.export_orders", { from, until });
            download({ name: file.name, type: "text/csv", content: file.csv });
          },
        },
      ]}
    >
      <ChooseTime
        address={address}
        onChange={(search) => {
          navigate({ to: "/shop/sales", search, replace: true }).catch(reportError);
        }}
      />
      <Loaded from={sales}>
        {(sold) =>
          sold.orders ? <Numbers sold={sold} time={time} /> : <Empty title={text.none} />
        }
      </Loaded>
    </Page>
  );
}

function Numbers({ sold, time }: { sold: Sold; time: ReportTime }) {
  const text = useWords(words);
  const names = usePageNames();
  const { number } = useFormat();
  const money = useMoney();
  const changeOf = useChange();
  const { now, before } = time;
  const { data: earlier } = useQuery(ask("shop.sales", { from: before.from, until: before.until }));
  const { data: points } = useQuery({
    ...ask("shop.sales_over_time", { steps: now.steps, until: now.until }),
    placeholderData: keepPreviousData,
  });
  const { data: pointsBefore } = useQuery(
    ask("shop.sales_over_time", { steps: before.steps, until: before.until }),
  );
  const change = (of: (sold: Sold) => number, isLessBetter = false) =>
    time.isCompared && earlier ? changeOf(of(sold), of(earlier), isLessBetter) : undefined;
  const amount = (label: string, which: "total" | "delivery" | "refunded") => (
    <Figure
      label={label}
      value={money(sold[which])}
      change={change(({ [which]: { $money } }) => $money[0], which === "refunded")}
    />
  );
  return (
    <div className="grid gap-10">
      <Figures>
        <Figure
          label={names.orders}
          value={number(sold.orders)}
          change={change(({ orders }) => orders)}
        />
        {amount(text.total, "total")}
        {amount(text.delivery, "delivery")}
        {amount(text.refunded, "refunded")}
      </Figures>
      {points && pointsBefore && (
        <MoneyChart
          title={text.overTime}
          currency={sold.total.$money[1]}
          time={time}
          now={points.map(({ total }) => total)}
          before={pointsBefore.map(({ total }) => total)}
        />
      )}
      <Section title={text.things}>
        <NumbersTable
          label={text.things}
          head={[text.item, text.quantity, text.amount]}
          rows={sold.things.map((thing) => ({
            id: thing.variant,
            cells: [nameOfThing(thing), number(thing.quantity), money(thing.total)],
          }))}
        />
      </Section>
    </div>
  );
}
