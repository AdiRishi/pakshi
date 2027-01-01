import { productsCollection } from "@repo/definition";
import {
  Empty,
  LinkList,
  Loaded,
  Loading,
  Notice,
  Page,
  Section,
  useFormat,
  useUi,
  useNow,
} from "@repo/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, Navigate } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

import { ask } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { otherOwner, ownerRole, teamQuery } from "../settings/team/data.ts";
import { recoveryWords } from "../settings/team/recovery-words.ts";
import { useMe } from "../shell/me.ts";
import { linkTo, useFirstPage, useMayOpen, useMenuItems, usePageNames } from "../shell/menu.tsx";
import { loadPart } from "../shell/part.ts";
import { linkToPlace } from "../shell/places.ts";
import { useCollection, useSite } from "../shell/site.ts";
import { attentionQuery, keyOf, type Item } from "./attention.ts";
import { Problems } from "./problems.tsx";
import { Tiles } from "./tiles.tsx";
import { words } from "./words.ts";

// Most sites have no shop.
const shopParts = () => loadPart(() => import("./shop-parts.tsx"));
const Sales = lazy(async () => ({ default: (await shopParts()).Sales }));
const RunningOut = lazy(async () => ({ default: (await shopParts()).RunningOut }));
const BeforeSelling = lazy(async () => ({ default: (await shopParts()).BeforeSelling }));

export function HomePage() {
  const { home } = getRouteApi("/studio/").useSearch();
  const first = useFirstPage();
  return !home && first ? <Navigate {...linkTo(first)} replace /> : <Home />;
}

function Home() {
  const { language, timeZone, texts, explain } = useUi();
  const names = usePageNames();
  const me = useMe();
  const mayOpen = useMayOpen();
  const query = useInfiniteQuery(attentionQuery);
  const more = query.hasNextPage
    ? async () => {
        await query.fetchNextPage({ throwOnError: true });
      }
    : undefined;
  const day = new Date(useNow()).toLocaleDateString(language, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone,
  });
  return (
    <Page title={names.home} facts={day.charAt(0).toLocaleUpperCase(language) + day.slice(1)}>
      {!me.isLooking && me.role.id === ownerRole && mayOpen("/settings/team") && (
        <OwnerReminder id={me.id} />
      )}
      {query.isRefetchError && (
        <Notice
          tone="bad"
          actions={[
            {
              label: texts.tryAgain,
              onAction: async () => {
                await query.refetch();
              },
            },
          ]}
        >
          {explain(query.error)}
        </Notice>
      )}
      <Loaded from={query}>
        {(items) => <Overview items={items} more={more} isOutdated={query.isRefetchError} />}
      </Loaded>
    </Page>
  );
}

function OwnerReminder({ id }: { id: string }) {
  const text = useWords(recoveryWords);
  const team = useQuery({ ...teamQuery, staleTime: 0, refetchInterval: 60_000 });
  const other = team.isSuccess && otherOwner(team.data, id);
  if (!other || other === "accepted") return null;
  return (
    <Notice
      title={text.alone}
      actions={[
        { label: text.invite, link: <Link to="/settings/team" search={{ invites: ownerRole }} /> },
        { label: text.review, link: <Link to="/settings/team" search={{ recovery: true }} /> },
      ]}
    >
      {other === "pending" ? text.pending : text.why} {text.powers}
    </Notice>
  );
}

function Overview({
  items,
  more,
  isOutdated,
}: {
  items: readonly Item[];
  more: (() => Promise<void>) | undefined;
  /** The last check failed, so nobody knows whether something else waits. */
  isOutdated: boolean;
}) {
  const text = useWords(words);
  const { shop, tiles } = useSite();
  const mayOpen = useMayOpen();
  const hasProducts = useCollection(productsCollection)?.can.publish === true;
  const hasOrders = mayOpen("/orders");
  const canPrepare = hasProducts || mayOpen("/settings/delivery");
  const canSeeSales = mayOpen("/shop/sales");
  const checkOrders = hasOrders && (canPrepare || canSeeSales);
  const orders = useQuery({
    ...ask("orders.list", { show: "all", search: null, cursor: null, limit: 1 }),
    enabled: checkOrders,
    refetchInterval: 60_000,
  });
  if (!shop && !items.length && !tiles.length) return isOutdated ? null : <Beginning />;
  const isNew = checkOrders && orders.data?.items.length === 0;
  const unknown = checkOrders && !orders.data;
  // Before the first order, a delivery price is a setup step.
  const problems = items.filter(
    ({ section, opens }) => section === "problem" && !(isNew && opens?.place === "deliveries"),
  );
  const isCalm = !problems.length && !unknown && !isOutdated && !(isNew && canPrepare);
  const oldestOrder = ({ at, opens }: Item) =>
    opens?.place === "orders" ? (at ?? Infinity) : Infinity;
  const waiting = items
    .filter(({ section }) => section === "waiting")
    .toSorted((one, other) => oldestOrder(one) - oldestOrder(other));
  const lately = items
    .filter(({ section }) => section === "lately")
    .toSorted((one, other) => (other.at ?? 0) - (one.at ?? 0))
    .slice(0, 6);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:has-[>aside:not(:empty)]:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <Problems items={problems} more={more} />
        {(waiting.length > 0 || isCalm) && <Waiting items={waiting} />}
        {checkOrders && orders.isPending && <Loading lines={1} />}
        {checkOrders && orders.isError && (
          <Notice
            tone="bad"
            actions={[
              {
                label: text.tryAgain,
                onAction: async () => {
                  await orders.refetch();
                },
              },
            ]}
          >
            {text.ordersUnavailable}
          </Notice>
        )}
        {shop && ((isNew && canPrepare) || (!hasOrders && hasProducts)) && (
          <Suspense>
            <BeforeSelling isKnownNew={isNew} />
          </Suspense>
        )}
        {canSeeSales && !unknown && !isNew && (
          <Suspense>
            <Sales />
          </Suspense>
        )}
        <Tiles />
      </div>
      <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 empty:hidden">
        {shop && mayOpen("/inventory") && (
          <Suspense>
            <RunningOut />
          </Suspense>
        )}
        <Asked items={items.filter(({ section }) => section === "asked")} />
        <Next items={items.filter(({ section }) => section === "next")} />
        <Lately items={lately} />
      </aside>
    </div>
  );
}

/** Where an item leads. One that this person can't open has nowhere to go, and isn't for them. */
function useRows() {
  const site = useSite();
  return (
    items: readonly Item[],
    line: (item: Item) => { readonly lead?: string; readonly detail?: string | undefined },
  ) =>
    items.flatMap((item) => {
      const link = item.opens && linkToPlace(item.opens, site);
      return link
        ? [{ id: keyOf(item), label: item.title, link: <Link {...link} />, ...line(item) }]
        : [];
    });
}

function Waiting({ items }: { items: readonly Item[] }) {
  const text = useWords(words);
  const { number, moment, momentInside } = useFormat();
  const rows = useRows()(items, ({ count, detail, at, opens }) => {
    if (count === null) {
      const said = [detail, at !== null && moment(at)].filter(Boolean).join(" ");
      return { lead: number(1), detail: said || undefined };
    }
    // Orders are packed in their order, and of the rest somebody wants to know what is new.
    const when = opens?.place === "orders" ? text.oldest : text.newest;
    return {
      lead: count < 100 ? number(count) : `${number(99)}+`,
      detail:
        [detail, at !== null && when(momentInside(at))].filter(Boolean).join(". ") || undefined,
    };
  });
  if (!rows.length) {
    return (
      <Section title={text.calm}>
        <p className="text-muted-foreground">{text.calmWhy}</p>
      </Section>
    );
  }
  return (
    <Section title={text.waiting}>
      <LinkList label={text.waiting} rows={rows} />
    </Section>
  );
}

/** What this person asked a colleague to look at. */
function Asked({ items }: { items: readonly Item[] }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const rows = useRows()(items, ({ detail, at }) => ({
    detail: [detail, at !== null && text.askedAt(momentInside(at))].filter(Boolean).join(" "),
  }));
  if (!rows.length) return null;
  return (
    <Section title={text.asked}>
      <LinkList label={text.asked} rows={rows} />
    </Section>
  );
}

/** What happens by itself. */
function Next({ items }: { items: readonly Item[] }) {
  const text = useWords(words);
  const { moment } = useFormat();
  const rows = useRows()(items, ({ at }) => ({ detail: at === null ? undefined : moment(at) }));
  if (!rows.length) return null;
  return (
    <Section title={text.next}>
      <LinkList label={text.next} rows={rows} />
    </Section>
  );
}

function Lately({ items }: { items: readonly Item[] }) {
  const text = useWords(words);
  const { moment, momentInside } = useFormat();
  // Of an answer, the name of its form, and of an entry, who changed it.
  const rows = useRows()(items, ({ detail, by, at }) => {
    const first = detail || by;
    if (at === null) return {};
    return { detail: first ? `${first}, ${momentInside(at)}` : moment(at) };
  });
  if (!rows.length) return null;
  return (
    <Section title={text.lately}>
      <LinkList label={text.lately} rows={rows} />
    </Section>
  );
}

/** The first day. Nothing has happened, so it says where to begin. */
function Beginning() {
  const text = useWords(words);
  const places = useMenuItems().filter(
    ({ part }) => !["home", "reports", "settings"].includes(part),
  );
  if (!places.length) return <Empty title={text.nothingHere}>{text.nothingHereWhy}</Empty>;
  return (
    <div className="max-w-3xl">
      <Section title={text.begin} description={text.beginWhy}>
        <LinkList
          label={text.begin}
          rows={places.slice(0, 5).map((item) => ({
            id: `${item.link.to} ${item.label}`,
            label: item.label,
            lead: <item.icon aria-hidden className="size-4" />,
            link: <Link {...linkTo(item)} />,
          }))}
        />
      </Section>
    </div>
  );
}
