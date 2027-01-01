import { math } from "@repo/definition/numbers/site";
import { dayOf, addDays } from "@repo/definition/time";
import { nameOfThing } from "@repo/definition/values";
import {
  download,
  Empty,
  Loaded,
  Section,
  SelectField,
  TextLink,
  useFormat,
  useNow,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";

import { api, ask, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { MoneyRows } from "../../money/evidence.tsx";
import { PayoutMark } from "../../money/marks.tsx";
import { useMoney } from "../../money/names.ts";
import { ChooseTime } from "../../reports/choose-time.tsx";
import { MoneyChart, usePointName } from "../../reports/money-chart.tsx";
import { NumbersTable } from "../../reports/numbers-table.tsx";
import { zoneName } from "../../reports/refresh.tsx";
import { timeOf, type ReportTime } from "../../reports/times.ts";
import { useCan } from "../../shell/me.ts";
import { useMayOpen } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { useClock, useSite } from "../../shell/site.ts";
import { followsSales } from "../data.ts";
import { OrderTabs } from "../orders/tabs.tsx";
import { words as orderWords } from "../orders/words.ts";
import { words } from "./words.ts";

type Sold = Answer<"shop.sales">;
type Interval = Answer<"shop.sales_over_time">[number];

const { useSearch } = getRouteApi("/studio/shop/sales");
function hasActivity(sold: Sold) {
  return (
    sold.orders > 0 ||
    sold.things.length > 0 ||
    [sold.refunded, sold.pending, sold.disputed, sold.invoiced, sold.credited, sold.goodwill].some(
      (amount) => amount.$money[0] !== 0,
    )
  );
}

const focusPeriod = (element: HTMLDivElement | null) => element?.focus({ preventScroll: true });
const save = ({ name, csv }: Answer<"shop.export_orders">) =>
  download({ name, type: "text/csv", content: csv });

export function SalesPage() {
  const jumpToPeriod = useLocation({ select: ({ hash }) => hash === "period" });
  const text = useWords(words);
  const navigate = useNavigate();
  const address = useSearch();
  const clock = useClock();
  const time = timeOf(address, clock, useNow());
  const { from, until, steps } = time.now;
  const { currencies, shop } = useSite();
  const can = useCan();
  const mayOpen = useMayOpen();
  const { customer, order } = address;
  const currency = address.currency ?? shop?.currency;
  const filters = {
    ...(currency && { currency }),
    ...(customer && { customer }),
    ...(order && { order }),
  };
  const range = { from, until, ...filters };
  const interval = { steps, until, ...filters };
  const sales = useQuery({ ...ask("shop.sales", range), ...followsSales });
  const points = useQuery({ ...ask("shop.sales_over_time", interval), ...followsSales });
  const { data: before } = useQuery(
    ask("shop.sales_over_time", { steps: time.before.steps, until: time.before.until, ...filters }),
  );
  const label = usePointName(time.unit);
  const index = address.period ? time.now.days.indexOf(address.period) : -1;
  const selected = sales.data && hasActivity(sales.data) ? points.data?.[index] : undefined;
  const next = time.now.days[index + 1];
  const { data: sold } = sales;
  const buyer = sold?.recent[0];
  return (
    <Page
      title={text.title}
      facts={[
        customer && buyer?.name,
        order && buyer && `#${buyer.number}`,
        currency,
        zoneName(clock.timeZone),
      ]
        .filter(Boolean)
        .join(" · ")}
      tabs={mayOpen("/orders") && <OrderTabs />}
      actions={[
        {
          label: text.exportSales,
          icon: <Download aria-hidden />,
          onAction: async () => save(await api.call("shop.export_sales", interval)),
        },
        ...(can("orders.read")
          ? [
              {
                label: text.download,
                icon: <Download aria-hidden />,
                onAction: async () => save(await api.call("shop.export_orders", range)),
              },
            ]
          : []),
      ]}
      aside={
        // An undefined aside changes the page layout and remounts the filters.
        sold ? (
          <>
            {selected && address.period && (
              <div
                id="period"
                key={address.period}
                ref={jumpToPeriod ? focusPeriod : undefined}
                tabIndex={-1}
                className="scroll-mt-20 lg:scroll-mt-4"
              >
                <Section
                  title={label(address.period)}
                  action={{
                    label: text.clear,
                    link: (
                      <Link
                        to="/shop/sales"
                        hash="activity"
                        search={{ ...address, period: undefined }}
                      />
                    ),
                  }}
                >
                  <Breakdown sold={selected} />
                  <TextLink
                    link={
                      <Link
                        to="/shop/sales"
                        search={{
                          ...filters,
                          days: [address.period, next ? addDays(next, -1) : time.last],
                        }}
                      />
                    }
                  >
                    {text.period}
                  </TextLink>
                </Section>
              </div>
            )}
            {sold.recent.length > 0 && <Recent sold={sold} />}
            <Settlement sold={sold} />
          </>
        ) : null
      }
    >
      <div className="flex flex-wrap items-end gap-4">
        <ChooseTime
          address={address}
          onChange={(search) => {
            navigate({ to: "/shop/sales", search: { ...filters, ...search }, replace: true }).catch(
              reportError,
            );
          }}
        />
        {currencies.length > 1 && (
          <SelectField
            label={text.currency}
            value={currency ?? null}
            choices={currencies.map((value) => ({ label: value, value }))}
            onChange={(value) => {
              if (value)
                navigate({
                  to: "/shop/sales",
                  search: { ...address, currency: value, period: undefined },
                }).catch(reportError);
            }}
          />
        )}
        {(customer || order) && (
          <TextLink
            link={
              <Link
                to="/shop/sales"
                search={{ ...address, customer: undefined, order: undefined }}
              />
            }
          >
            {text.all}
          </TextLink>
        )}
      </div>
      <Loaded from={sales}>
        {(report) =>
          hasActivity(report) ? (
            <>
              <Section title={report.disputed.$money[0] ? text.retained : text.overTime}>
                <Breakdown sold={report} />
                <p className="text-muted-foreground">{text.basis}</p>
              </Section>
              <Loaded from={points}>
                {(rows) => (
                  <Activity
                    time={time}
                    rows={rows}
                    before={before ?? []}
                    currency={report.total.$money[1]}
                  />
                )}
              </Loaded>
              <Products sold={report} />
            </>
          ) : (
            <Empty title={text.none} />
          )
        }
      </Loaded>
    </Page>
  );
}

function Breakdown({ sold }: { sold: Interval }) {
  const text = useWords(words);
  const money = useMoney();
  const { number, money: format } = useFormat();
  const { total, pending, refunded, disputed, retained, tax, invoiced, credited, goodwill } = sold;
  const currency = total.$money[1];
  const billed = math.fromWire(invoiced).minus(math.fromWire(credited));
  const line = (label: string, value: string) => (
    <div className="flex justify-between gap-2">
      <dt>{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
  return (
    <>
      <div className="text-3xl font-semibold tracking-tight tabular-nums">{money(retained)}</div>
      <dl className="grid gap-2">
        {line(text.orders, number(sold.orders))}
        {line(text.total, money(total))}
        {line(text.refunded, format(-refunded.$money[0] || 0, currency))}
        {disputed.$money[0] !== 0 && line(text.disputed, format(-disputed.$money[0], currency))}
        {pending.$money[0] !== 0 && line(text.pending, money(pending))}
        {goodwill.$money[0] !== 0 && line(text.goodwill, money(goodwill))}
      </dl>
      {(invoiced.$money[0] !== 0 || credited.$money[0] !== 0) && (
        <>
          <h3 className="border-border border-t pt-3">{text.docs}</h3>
          <dl className="grid gap-2">
            {line(text.invoiced, money(invoiced))}
            {line(text.credited, money(credited))}
            {line(text.tax, money(tax))}
            {line(text.beforeTax, money(billed.minus(math.fromWire(tax)).wire))}
          </dl>
          {billed.units !== retained.$money[0] && (
            <p className="text-muted-foreground">{text.issued}</p>
          )}
        </>
      )}
    </>
  );
}

function Activity({
  time,
  rows,
  before,
  currency,
}: {
  time: ReportTime;
  rows: readonly Interval[];
  before: readonly Interval[];
  currency: string;
}) {
  const text = useWords(words);
  const address = useSearch();
  const label = usePointName(time.unit);
  const money = useMoney();
  const activity = text.activity[time.unit];
  const disputes = rows.some((row) => row.disputed.$money[0] !== 0);
  return (
    <>
      <MoneyChart
        title={disputes ? text.retained : text.overTime}
        currency={currency}
        time={time}
        now={rows.map((row) => row.retained)}
        before={before.map((row) => row.retained)}
      />
      <Section title={activity}>
        <div id="activity" tabIndex={-1} className="scroll-mt-20 overflow-x-auto lg:scroll-mt-4">
          <NumbersTable
            label={activity}
            head={[
              text.date,
              text.payments,
              text.refunds,
              ...(disputes ? [text.disputed] : []),
              text.net,
            ]}
            rows={rows.map((row, i) => {
              const day = time.now.days[i] ?? time.first;
              const date = label(day);
              return {
                id: day,
                cells: [
                  <TextLink
                    key={day}
                    link={
                      <Link to="/shop/sales" hash="period" search={{ ...address, period: day }} />
                    }
                  >
                    {address.period === day ? <strong>{date}</strong> : date}
                  </TextLink>,
                  money(row.total),
                  money(row.refunded),
                  ...(disputes ? [money(row.disputed)] : []),
                  money(row.retained),
                ],
              };
            })}
          />
        </div>
      </Section>
    </>
  );
}

function Products({ sold }: { sold: Sold }) {
  const text = useWords(words);
  const { number } = useFormat();
  const money = useMoney();
  if (!sold.things.length) return null;
  return (
    <Section title={text.things} description={text.products}>
      <NumbersTable
        label={text.things}
        head={[text.item, text.quantity, text.amount]}
        rows={sold.things.map((thing) => ({
          id: thing.variant,
          cells: [nameOfThing(thing), number(thing.quantity), money(thing.total)],
        }))}
      />
      <p>
        {text.delivery} · {money(sold.delivery)}
      </p>
    </Section>
  );
}

function Recent({ sold }: { sold: Sold }) {
  const text = useWords(words);
  const { order } = useWords(orderWords);
  const address = useSearch();
  const money = useMoney();
  return (
    <Section title={text.latest}>
      <MoneyRows
        label={text.latest}
        rows={sold.recent.map((row) => ({
          id: row.id,
          title: (
            <TextLink link={<Link to="/orders/$order" params={{ order: row.number }} />}>
              {order(row.number)}
            </TextLink>
          ),
          amount: money(row.retained),
          details: [
            row.name,
            row.refunded.$money[0] > 0 && `${text.refunds} ${money(row.refunded)}`,
            row.pending.$money[0] > 0 && `${text.pending} ${money(row.pending)}`,
            row.credits.length > 0 && `${text.credits} · ${row.credits.join(", ")}`,
            row.customer && !address.customer && (
              <TextLink
                link={
                  <Link
                    to="/shop/sales"
                    search={{ ...address, order: undefined, customer: row.customer }}
                  />
                }
              >
                {text.customer}
              </TextLink>
            ),
          ],
        }))}
      />
    </Section>
  );
}

function Settlement({ sold }: { sold: Sold }) {
  const text = useWords(words);
  const { time, days } = useSearch();
  const { day } = useFormat();
  const { timeZone } = useClock();
  const money = useMoney();
  return (
    <Section title={text.bank}>
      {sold.payouts.length > 0 ? (
        <>
          <MoneyRows
            label={text.bank}
            rows={sold.payouts.map((row) => ({
              id: row.id,
              title: (
                <TextLink link={<Link to="/payments/payouts/$id" params={{ id: row.id }} />}>
                  {row.reference}
                </TextLink>
              ),
              amount: money(row.received),
              mark: <PayoutMark state={row.state} />,
              details: [
                day(dayOf(row.at, timeZone)),
                text.fees(money(row.fees)),
                row.received.$money[1],
              ],
            }))}
          />
          <p className="text-muted-foreground">{text.settlement}</p>
        </>
      ) : (
        <p className="text-muted-foreground">{text.noPayout}</p>
      )}
      <TextLink link={<Link to="/payments/payouts" search={{ time, days }} />}>
        {text.payouts}
      </TextLink>
    </Section>
  );
}
