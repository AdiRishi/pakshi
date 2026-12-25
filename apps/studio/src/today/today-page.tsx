import { dayOf, timeText } from "@repo/definition/values";
import { useQuery } from "@tanstack/react-query";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight, ExternalLink, Pencil } from "lucide-react";
import { lazy, Suspense, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ask, type Answer } from "../api.ts";
import { buttonClass } from "../components/button.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { formatRecent, nameDay } from "../format/dates.ts";
import { useNow } from "../format/now.ts";
import { useMe } from "../shell/me.ts";
import { linkTo, useMenuItems } from "../shell/menu.tsx";
import { loadPart } from "../shell/part.ts";
import { useClock, useSite, type Site } from "../shell/site.ts";

const FailedWork = lazy(async () => ({
  default: (await loadPart(() => import("./failed-work.tsx"))).FailedWork,
}));

type Item = Answer<"attention.list">[number];

/** Where an item leads, or nothing if this person doesn't see that part. */
function linkOf({ opens }: Item, { collections }: Site): LinkProps | undefined {
  if (!opens) return undefined;
  if (opens.place === "orders") return { to: "/shop/orders" };
  if (opens.place === "stock") return { to: "/shop/stock" };
  if (opens.place === "deliveries") return { to: "/shop/deliveries" };
  if (opens.place === "payments") return { to: "/payments" };
  if (opens.place === "payment") return { to: "/payments/$id", params: { id: opens.id } };
  if (opens.place === "subscription")
    return { to: "/payments/memberships/$id", params: { id: opens.id } };
  const collection = collections.find(({ name }) => name === opens.collection);
  if (!collection) return undefined;
  const { name, made } = collection;
  const id = opens.place === "entry" ? opens.id : undefined;
  if (made === "form")
    return id === undefined
      ? { to: "/messages/$form", params: { form: name } }
      : { to: "/messages/$form/$id", params: { form: name, id } };
  if (made === "records")
    return id === undefined
      ? {
          to: "/records/$collection",
          params: { collection: name },
          search: opens.place === "collection" && opens.where ? { where: opens.where } : {},
        }
      : { to: "/records/$collection/$id", params: { collection: name, id } };
  return id === undefined
    ? {
        to: "/content/$collection",
        params: { collection: name },
        search: opens.place === "collection" && opens.show !== "all" ? { show: opens.show } : {},
      }
    : { to: "/content/$collection/$id", params: { collection: name, id } };
}

export function TodayPage() {
  const { t } = useTranslation("start");
  const clock = useClock();
  const { name, address } = useSite();
  const me = useMe();
  // An email that failed is here some seconds after somebody pressed a button that sends it.
  const query = useQuery({ ...ask("attention.list", {}), staleTime: 0, refetchInterval: 15_000 });
  const today = new Date(useNow()).toLocaleDateString(clock.locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: clock.timeZone,
  });
  const items = query.data ?? [];
  const first = me.name.split(" ")[0] ?? me.name;
  const inSection = (...sections: readonly Item["section"][]) =>
    items.filter(({ section }) => sections.includes(section));
  const waiting = inSection("problem", "waiting");

  return (
    <div className="max-w-[72rem] px-5 pt-8 pb-16 sm:px-8 lg:px-12 lg:pt-14">
      <title>{name}</title>
      <header>
        <p className="text-muted-foreground">
          {today.charAt(0).toLocaleUpperCase() + today.slice(1)}
        </p>
        <h1 className="mt-1 max-w-[24ch] text-3xl leading-[1.15] font-bold lg:text-[2.75rem]">
          {query.data &&
            (waiting.length
              ? t("today.waiting", { name: first })
              : t("today.calm", { name: first }))}
          {!query.data && t("today.hello", { name: first })}
        </h1>
      </header>
      {query.isPending && <Loading rows={4} />}
      {query.isLoadingError && <LoadFailed error={query.error} retry={() => query.refetch()} />}
      {query.data && (
        // A phone shows what happens next before what is over.
        <div className="mt-8 grid content-start gap-x-16 gap-y-12 lg:mt-12 lg:grid-flow-dense lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-[auto_1fr] [&>*]:lg:col-start-1">
          {waiting.length > 0 && <Waiting items={waiting} />}
          {items.length === 0 && <Beginning />}
          <div className="lg:row-span-2 lg:row-start-1 lg:[&&]:col-start-2">
            <Next items={inSection("next")} />
          </div>
          <Lately items={inSection("lately").slice(0, 6)} />
        </div>
      )}
      <p className="mt-12 lg:hidden">
        <a href={address} target="_blank" rel="noreferrer" className={buttonClass()}>
          <ExternalLink aria-hidden />
          {t("shell.seeSite")}
        </a>
      </p>
    </div>
  );
}

function Row({
  item,
  className,
  children,
}: {
  item: Item;
  className: string;
  children: ReactNode;
}) {
  const link = linkOf(item, useSite());
  return link ? (
    <Link {...link} className={`${className} hover:bg-wash`}>
      {children}
    </Link>
  ) : (
    <div className={className}>{children}</div>
  );
}

const keyOf = ({ section, title, opens, at, failedJobs }: Item) =>
  failedJobs?.ids[0] ?? [section, title, JSON.stringify(opens), at].join(" ");

/** What somebody has to do. How many there are is what they look for, so it comes first. */
function Waiting({ items }: { items: readonly Item[] }) {
  const { t } = useTranslation("start");
  const site = useSite();
  return (
    <section aria-label={t("today.waitingLabel")}>
      <ul className="border-line divide-line divide-y border-y">
        {items.map((item) => {
          const { section, title, detail, count, failedJobs } = item;
          return (
            <li key={keyOf(item)}>
              <Row
                item={item}
                className="-mx-3 flex items-center gap-5 rounded-lg px-3 py-4 transition-colors duration-150"
              >
                <span
                  aria-hidden
                  className={
                    section === "problem"
                      ? "bg-danger-wash text-danger grid size-12 shrink-0 place-items-center rounded-full text-2xl font-bold"
                      : "bg-beak-wash text-beak-ink grid h-12 min-w-12 shrink-0 place-items-center rounded-full px-2 text-xl font-bold"
                  }
                >
                  {section === "problem" ? (
                    "!"
                  ) : count === null ? (
                    <Pencil className="size-5" />
                  ) : count < 100 ? (
                    count
                  ) : (
                    "99+"
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-lg leading-snug font-semibold wrap-anywhere">
                    {title}
                  </span>
                  <span className="text-muted-foreground block text-pretty">
                    {detail || (section === "waiting" && t("today.toDo"))}
                  </span>
                </span>
                {linkOf(item, site) && (
                  <ChevronRight aria-hidden className="text-control size-5 shrink-0" />
                )}
              </Row>
              {failedJobs && (
                <Suspense>
                  <FailedWork {...failedJobs} title={title} />
                </Suspense>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What happens by itself, on the days when it does. */
function Next({ items }: { items: readonly Item[] }) {
  const { t } = useTranslation("start");
  const clock = useClock();
  const days = Map.groupBy(
    items.filter((item) => item.at !== null),
    ({ at }) => dayOf(at ?? 0, clock.timeZone),
  );
  return (
    <section>
      <h2 className="mb-4 text-lg">{t("today.next")}</h2>
      {days.size === 0 && (
        <p className="text-muted-foreground text-pretty">{t("today.nothingNext")}</p>
      )}
      <div className="grid gap-6">
        {[...days].map(([day, onDay]) => (
          <div key={day}>
            <h3 className="text-muted-foreground border-line border-b pb-1.5 font-normal tracking-normal">
              {nameDay(onDay[0]?.at ?? 0, clock)}
            </h3>
            <ul>
              {onDay.map((item) => (
                <li key={keyOf(item)}>
                  <Row item={item} className="-mx-3 flex gap-4 rounded-lg px-3 py-2.5">
                    <span className="min-w-12 shrink-0 font-semibold">
                      {timeText(item.at ?? 0, clock)}
                    </span>
                    <span className="wrap-anywhere">
                      {t("today.goesOnline", { title: item.title || t("common.untitled") })}
                    </span>
                  </Row>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function Lately({ items }: { items: readonly Item[] }) {
  const { t } = useTranslation("start");
  const clock = useClock();
  if (!items.length) return null;
  return (
    <section>
      <h2 className="mb-2 text-lg">{t("today.lately")}</h2>
      <ul>
        {items.map((item) => (
          <li key={keyOf(item)}>
            <Row
              item={item}
              className="-mx-3 flex items-baseline justify-between gap-4 rounded-lg px-3 py-2.5"
            >
              <span className="min-w-0 wrap-anywhere">{item.title || t("common.untitled")}</span>
              <span className="text-muted-foreground shrink-0 text-sm">
                {[item.by, item.at !== null && formatRecent(item.at, clock)]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </Row>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The first day. Nothing has happened, so it says where to begin. */
function Beginning() {
  const { t } = useTranslation("start");
  const places = useMenuItems().filter(
    ({ part }) => part !== "home" && part !== "reports" && part !== "settings",
  );
  if (!places.length) return <p className="max-w-[50ch] text-pretty">{t("today.noAccess")}</p>;
  return (
    <section>
      <h2 className="text-lg">{t("today.begin")}</h2>
      <p className="text-muted-foreground mt-1 max-w-[50ch] text-pretty">{t("today.beginHelp")}</p>
      <ul className="border-line divide-line mt-4 divide-y border-y">
        {places.slice(0, 5).map(({ label, link, icon: Icon }) => (
          <li key={`${link.to} ${label}`}>
            <Link
              {...linkTo({ link })}
              className="hover:bg-wash -mx-3 flex min-h-13 items-center gap-3.5 rounded-lg px-3"
            >
              <Icon aria-hidden className="text-accent size-5" />
              <span className="flex-1 font-medium">{label}</span>
              <ChevronRight aria-hidden className="text-control size-4.5" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
