import { dayOf } from "@repo/definition/values";
import { download, Empty, Figure, Figures, Loaded, Section, TextLink, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";

import { api, ask, type Answer } from "../api.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { ChooseTime } from "../reports/choose-time.tsx";
import { MoneyChart, useChange } from "../reports/money-chart.tsx";
import { timeOf, type ReportTime } from "../reports/times.ts";
import { Page } from "../shell/page.tsx";
import { useClock } from "../shell/site.ts";
import { OwnAlerts } from "./alerts.tsx";
import { alertsQuery, type PayoutLine } from "./data.ts";
import { MoneyRows } from "./evidence.tsx";
import { PayoutMark } from "./marks.tsx";
import { useMoney } from "./names.ts";
import { words as ofPayment } from "./payment-words.ts";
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
  const query = useQuery(ask("money.payouts", { steps, until }));
  const { data: alerts = [] } = useQuery(alertsQuery);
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
      <OwnAlerts alerts={alerts.filter(({ isLostPayout }) => isLostPayout)} />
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
  const ofPayout = useWords(ofPayment);
  const { number } = useFormat();
  const money = useMoney();
  const changeOf = useChange();
  const { currency, received, fees, missing, count, unchecked, overTime, latest } = paidOut;
  const [toCheck, compared] = [
    latest.filter(({ state }) => state !== "arrived"),
    latest.filter(({ state }) => state === "arrived"),
  ];
  return (
    <div className="grid gap-4">
      <Figures>
        <Figure
          label={text.received}
          value={money(received)}
          change={changeOf(received.$money[0], earlier?.received.$money[0])}
        />
        {missing.$money[0] !== 0 && <Figure label={ofPayout.didntArrive} value={money(missing)} />}
        <Figure label={text.fees} value={money(fees)} />
        <Figure label={ofPayout.unchecked} value={number(unchecked)} />
      </Figures>
      <Payouts title={ofPayout.toLookAt} payouts={toCheck} />
      <Payouts title={ofPayout.compared} payouts={compared} />
      {latest.length < count && (
        <p className="text-muted-foreground">{text.onlyLatest(number(latest.length))}</p>
      )}
      <MoneyChart
        title={text.received}
        currency={currency}
        time={time}
        now={overTime}
        before={earlier?.overTime ?? []}
      />
    </div>
  );
}

function Payouts({ title, payouts }: { title: string; payouts: readonly PayoutLine[] }) {
  const text = useWords(ofPayment);
  const { number, day } = useFormat();
  const { timeZone } = useClock();
  const money = useMoney();
  if (!payouts.length) return null;
  return (
    <Section title={title}>
      <MoneyRows
        label={title}
        rows={payouts.map((one) => ({
          id: one.id,
          title: (
            <TextLink link={<Link to="/payments/payouts/$id" params={{ id: one.id }} />}>
              {text.payoutOf(day(dayOf(one.at, timeZone)))}
            </TextLink>
          ),
          amount: money(one.received),
          mark: <PayoutMark state={one.state} />,
          details: [
            `${one.provider} ${one.reference}`,
            text.ofPayments(number(one.payments), one.payments === 1),
            one.fees.$money[0] !== 0 && text.fee(money(one.fees)),
            one.failedAt !== null && text.sentBack(day(dayOf(one.failedAt, timeZone))),
          ],
        }))}
      />
    </Section>
  );
}
