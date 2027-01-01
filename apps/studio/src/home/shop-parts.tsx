import { productsCollection } from "@repo/definition";
import { dayOf } from "@repo/definition/time";
import { nameOfThing } from "@repo/definition/values";
import {
  Failed,
  Figure,
  Figures,
  LinkList,
  Mark,
  Section,
  useFormat,
  useUi,
  type LinkRow,
} from "@repo/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask, type Answer } from "../api.ts";
import { entriesQuery } from "../content/data.ts";
import { addDays } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { isBroken, providersQuery } from "../money/data.ts";
import { daysFrom } from "../reports/times.ts";
import { deliveriesQuery } from "../settings/delivery/data.ts";
import { useMayOpen } from "../shell/menu.tsx";
import { useClock, useCollection, useSite } from "../shell/site.ts";
import { followsSales } from "../shop/data.ts";
import { words } from "./words.ts";

type Sold = Answer<"shop.sales">;

/** Whole days, so that a number doesn't look small only because the day isn't over. */
function useSales(from: number, until: number) {
  const clock = useClock();
  const today = dayOf(useNow(), clock.timeZone);
  return useQuery({
    ...ask("shop.sales", daysFrom(today, from, until, clock)),
    // Only today goes on.
    refetchInterval: until > 0 ? 60_000 : false,
  });
}

/** How the shop is doing. */
export function Sales() {
  const text = useWords(words);
  const { language, timeZone } = useUi();
  const { money, number } = useFormat();
  const today = useSales(0, 1);
  const yesterday = useSales(-1, 0);
  const sameDayBefore = useSales(-8, -7);
  const week = useSales(-7, 0);
  const weekBefore = useSales(-14, -7);
  const all = [today, yesterday, sameDayBefore, week, weekBefore];
  const now = useNow();

  const failed = all.find(({ isLoadingError }) => isLoadingError);
  if (failed?.error) {
    return (
      <Failed
        error={failed.error}
        onRetry={async () => {
          await Promise.all(all.map(({ refetch }) => refetch()));
        }}
      />
    );
  }
  if (!today.data || !yesterday.data || !sameDayBefore.data || !week.data || !weekBefore.data) {
    return null;
  }

  const weekday = new Date(`${addDays(dayOf(now, timeZone), -1)}T00:00Z`).toLocaleDateString(
    language,
    { weekday: "long", timeZone: "UTC" },
  );
  const written = ({ $money }: Sold["total"]) => money(...$money);
  const ordersOf = ({ orders }: Sold) => (
    <p className="text-muted-foreground">{text.orders(orders, number(orders))}</p>
  );
  const change = (sold: Sold["total"], before: Sold["total"], than: string) => {
    const [[amount], [amountBefore]] = [sold.$money, before.$money];
    return amountBefore ? { by: (amount - amountBefore) / amountBefore, than } : undefined;
  };
  return (
    <Figures>
      <Figure label={text.today} value={written(today.data.total)}>
        {ordersOf(today.data)}
      </Figure>
      <Figure
        label={text.yesterday}
        value={written(yesterday.data.total)}
        change={change(yesterday.data.total, sameDayBefore.data.total, text.thanWeekday(weekday))}
      >
        {ordersOf(yesterday.data)}
      </Figure>
      <Figure
        label={text.week}
        value={written(week.data.total)}
        change={change(week.data.total, weekBefore.data.total, text.thanWeek)}
      >
        {ordersOf(week.data)}
      </Figure>
      <Figure label={text.refunded} value={written(week.data.refunded)} />
    </Figures>
  );
}

export function RunningOut() {
  const text = useWords(words);
  const { number } = useFormat();
  const query = useQuery({
    ...ask("stock.list", { show: "warnings", search: null, cursor: null, limit: 5 }),
    ...followsSales,
  });
  const rows = (query.data?.items ?? []).map((stock): LinkRow => ({
    id: stock.variant,
    label: nameOfThing(stock),
    end:
      (stock.available ?? 0) > 0 ? (
        text.left(number(stock.available ?? 0))
      ) : (
        <Mark tone="bad">{text.soldOut}</Mark>
      ),
    link: <Link to="/inventory" search={{ list: "all", q: nameOfThing(stock) }} />,
  }));
  if (!rows.length && !query.isLoadingError) return null;
  return (
    <Section
      title={text.runningOut}
      action={{ label: text.allStock, link: <Link to="/inventory" /> }}
    >
      {query.isLoadingError ? (
        <Failed
          error={query.error}
          onRetry={async () => {
            await query.refetch();
          }}
        />
      ) : (
        <LinkList label={text.runningOut} rows={rows} />
      )}
    </Section>
  );
}

interface BeforeSellingProps {
  /** `false` for somebody whose role doesn't include the orders, and who only gets what is open. */
  isKnownNew: boolean;
}

/** Before the first order, Home says what is left to do until the shop can sell. */
export function BeforeSelling({ isKnownNew }: BeforeSellingProps) {
  const text = useWords(words);
  const mayOpen = useMayOpen();
  const { languages, payments, shop } = useSite();
  const hasProducts = useCollection(productsCollection)?.can.publish === true;
  const hasDelivery = isKnownNew && mayOpen("/settings/delivery");
  const hasPayments = isKnownNew && payments && mayOpen("/settings/connections");
  const online = useInfiniteQuery({
    ...entriesQuery(productsCollection, languages[0], "published", {}),
    enabled: hasProducts,
  });
  const deliveries = useQuery({ ...deliveriesQuery, enabled: hasDelivery });
  const providers = useQuery({ ...providersQuery, enabled: hasPayments });

  const state = (isDone: boolean | undefined, failed: boolean) => {
    if (failed) return <Mark tone="bad">{text.unavailable}</Mark>;
    if (isDone === undefined) return <Mark>{text.checking}</Mark>;
    return <Mark tone={isDone ? "good" : "waiting"}>{isDone ? text.done : text.toDo}</Mark>;
  };
  const steps: LinkRow[] = [];
  const isOnline = online.data && online.data.items.length > 0;
  if (hasProducts && (isKnownNew || isOnline === false)) {
    steps.push({
      id: "products",
      label: text.products,
      detail: text.productsWhy,
      end: state(isOnline, online.isError),
      link: <Link to="/content/$collection" params={{ collection: productsCollection }} />,
    });
  }
  if (hasDelivery) {
    steps.push({
      id: "delivery",
      label: text.delivery,
      detail: text.deliveryWhy,
      end: state(deliveries.data && deliveries.data.length > 0, deliveries.isError),
      link: <Link to="/settings/delivery" />,
    });
  }
  if (hasPayments) {
    steps.push({
      id: "payments",
      label: text.payments,
      detail: text.paymentsWhy,
      end: state(
        providers.data?.some(
          (provider) => !isBroken(provider) && provider.currencies.includes(shop?.currency ?? ""),
        ),
        providers.isError,
      ),
      link: <Link to="/settings/connections" />,
    });
  }
  if (!steps.length) return null;
  return (
    <Section title={text.untilOpen} description={steps.length > 1 ? text.untilOpenWhy : undefined}>
      <LinkList label={text.untilOpen} rows={steps} />
    </Section>
  );
}
