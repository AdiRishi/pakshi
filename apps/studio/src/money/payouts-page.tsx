import { dayOf } from "@repo/definition/values";
import { download, Empty, Figure, Figures, Loaded, Section, useFormat } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";

import { api, ask, type Answer } from "../api.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { ChooseTime } from "../reports/choose-time.tsx";
import { MoneyChart, useChange } from "../reports/money-chart.tsx";
import { NumbersTable } from "../reports/numbers-table.tsx";
import { timeOf, type ReportTime } from "../reports/times.ts";
import { Page } from "../shell/page.tsx";
import { useClock } from "../shell/site.ts";
import { useMoney } from "./names.ts";
import { MoneyTabs } from "./tabs.tsx";
import { words } from "./words.ts";

type PaidOut = Answer<"money.payouts">[number];

const { useSearch } = getRouteApi("/studio/payments/payouts");

/** What arrived in the bank account in some days, and the bookkeeper's file of it. */
export function PayoutsPage() {
  const { payouts: text } = useWords(words);
  const navigate = useNavigate();
  const address = useSearch();
  const time = timeOf(address, useClock(), useNow());
  const { from, until, steps } = time.now;
  const { before } = time;
  const query = useQuery({
    ...ask("money.payouts", { steps, until }),
    placeholderData: keepPreviousData,
  });
  const { data: earlier } = useQuery(
    ask("money.payouts", { steps: before.steps, until: before.until }),
  );
  return (
    <Page
      title={text.title}
      tabs={<MoneyTabs />}
      actions={[
        {
          label: text.download,
          icon: <Download aria-hidden />,
          onAction: async () => {
            const file = await api.call("money.export", { from, until, by: "payout" });
            download({ name: file.name, type: "text/csv", content: file.csv });
          },
        },
      ]}
    >
      <ChooseTime
        address={address}
        onChange={(search) => {
          navigate({ to: "/payments/payouts", search, replace: true }).catch(reportError);
        }}
      />
      <Loaded from={query}>
        {(all) =>
          all.length > 0 ? (
            <div className="grid gap-14">
              {all.map((one) => (
                <OneCurrency
                  key={one.currency}
                  paidOut={one}
                  earlier={earlier?.find(({ currency }) => currency === one.currency)}
                  time={time}
                />
              ))}
            </div>
          ) : (
            <Empty title={text.none}>{text.noneWhy}</Empty>
          )
        }
      </Loaded>
    </Page>
  );
}

interface OneCurrencyProps {
  paidOut: PaidOut;
  earlier: PaidOut | undefined;
  time: ReportTime;
}

function OneCurrency({ paidOut, earlier, time }: OneCurrencyProps) {
  const { payouts: text } = useWords(words);
  const { number, day } = useFormat();
  const money = useMoney();
  const changeOf = useChange();
  const { timeZone } = useClock();
  const { currency, received, fees, count, overTime, latest } = paidOut;
  return (
    <div className="grid gap-10">
      <Figures>
        <Figure
          label={text.received}
          value={money(received)}
          change={
            time.isCompared ? changeOf(received.$money[0], earlier?.received.$money[0]) : undefined
          }
        />
        <Figure label={text.fees} value={money(fees)} />
        <Figure label={text.count} value={number(count)} />
      </Figures>
      <MoneyChart
        title={text.received}
        currency={currency}
        time={time}
        now={overTime}
        before={earlier?.overTime ?? []}
      />
      <Section
        title={text.each}
        description={latest.length < count ? text.onlyLatest(number(latest.length)) : undefined}
      >
        <NumbersTable
          label={text.each}
          head={[text.day, text.payments, text.fees, text.arrived]}
          rows={latest.map((one) => ({
            id: `${one.provider} ${one.id}`,
            cells: [
              <span key="day" className="flex flex-wrap gap-x-3">
                <span>{day(dayOf(one.at, timeZone))}</span>
                <span className="text-muted-foreground">{one.provider}</span>
              </span>,
              number(one.payments),
              money(one.fees),
              money(one.received),
            ],
          }))}
        />
      </Section>
    </div>
  );
}
