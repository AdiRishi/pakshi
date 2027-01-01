import { dayOf } from "@repo/definition/time";
import {
  Bars,
  Empty,
  Figure,
  Figures,
  LineChart,
  Loaded,
  Notice,
  toast,
  useFormat,
  useUi,
  useNow,
} from "@repo/ui";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";

import { api, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { useClock } from "../shell/site.ts";
import { ChoosePeriod } from "./choose-time.tsx";
import { words as dashboard } from "./explore-words.ts";
import { Explore } from "./explore.tsx";
import { useChange, usePointName } from "./money-chart.tsx";
import { NotRefreshed, useRefresh, zoneName } from "./refresh.tsx";
import { visitPeriods } from "./routes.ts";
import { words as timeWords } from "./time-words.ts";
import { words } from "./visit-words.ts";

type Visits = Answer<"visits.look">;
type VisitPeriod = (typeof visitPeriods)[number];

const route = getRouteApi("/studio/visits");

const visitsQuery = (period: VisitPeriod) =>
  queryOptions({
    queryKey: ["visits.report", period],
    queryFn: () => api.call("visits.look", { period }),
    refetchInterval: period === "today" ? 60_000 : false,
  });

/** Whether a report is still about the period that it was read for. Another day has other ones. */
function useIsCurrent(period: VisitPeriod) {
  const { timeZone } = useClock();
  const now = useNow();
  const daysFrom = (at: number) => dayOf(at, timeZone).slice(0, period === "year" ? 7 : 10);
  return (visits: Visits) =>
    visits.timeZone === timeZone &&
    visits.refreshedAt !== null &&
    daysFrom(visits.refreshedAt) === daysFrom(now);
}

export function VisitsPage() {
  const canExplore = useCan()("website.analytics");
  const { explore } = route.useSearch();
  return explore && canExplore ? <Explore /> : <Summary canExplore={canExplore} />;
}

function Summary({ canExplore }: { canExplore: boolean }) {
  const { explore } = useWords(dashboard);
  const text = useWords(words);
  const { explain } = useUi();
  const { momentInside } = useFormat();
  const { period = "month" } = route.useSearch();
  const navigate = route.useNavigate();
  const isCurrent = useIsCurrent(period);
  const { data, error, refetch } = useQuery(visitsQuery(period));
  const visits = data && (!error || isCurrent(data)) ? data : undefined;
  const refresh = useRefresh(async () => {
    const { data: next, error: failed } = await refetch();
    // The Runtime keeps a report for a while, and then nothing on the page would change.
    if (
      !failed &&
      next &&
      !next.stale &&
      next.refreshedAt !== null &&
      next.refreshedAt === visits?.refreshedAt
    )
      toast.success(text.isNewest);
  });
  const problem = error ? explain(error) : visits?.stale && text.notAnswered;
  return (
    <Page
      title={usePageNames().visits}
      facts={visits && <Freshness data={visits} />}
      actions={[refresh]}
      mainAction={
        canExplore
          ? { label: explore, link: <Link to="/visits" search={{ explore: true }} /> }
          : undefined
      }
    >
      <ChoosePeriod
        first={visits?.first}
        last={visits?.last}
        value={period}
        choices={visitPeriods.map((value) => ({ value, label: text.periods[value] }))}
        onChange={(next) => {
          navigate({ search: { period: next }, replace: true }).catch(reportError);
        }}
      />
      {visits && visits.refreshedAt !== null && problem && (
        <NotRefreshed why={problem} since={momentInside(visits.refreshedAt)} />
      )}
      <Loaded from={{ data: visits, error, refetch }}>
        {(shown) => <Report data={shown} period={period} />}
      </Loaded>
    </Page>
  );
}

function Freshness({ data: { latestAt, refreshedAt, timeZone } }: { data: Visits }) {
  const text = useWords(words);
  const { momentInside } = useFormat();

  return (
    <p>
      {refreshedAt !== null &&
        (latestAt === null ? text.noLatest : text.latest(momentInside(latestAt)))}{" "}
      {refreshedAt !== null && text.refreshed(momentInside(refreshedAt))}{" "}
      {text.clock(zoneName(timeZone))}
    </p>
  );
}

function Report({ data, period }: { data: Visits; period: VisitPeriod }) {
  const text = useWords(words);
  const { status, now } = data;
  if (status === "disabled" || status === "unavailable")
    return <Empty title={text[status]}>{text[`${status}Help`]}</Empty>;
  return (
    <>
      <Coverage data={data} period={period} />
      {now?.views ? (
        <Numbers data={data} now={now} period={period} />
      ) : period === "today" ? (
        <Empty title={text.noneToday} />
      ) : now ? (
        <Empty title={text.none}>{text.noneHelp}</Empty>
      ) : (
        <Empty title={text.noneSeen}>{text.noneSeenHelp}</Empty>
      )}
    </>
  );
}

/** What the numbers leave out, so that nobody takes a gap for a quiet day. */
function Coverage({ data, period }: { data: Visits; period: VisitPeriod }) {
  const text = useWords(words);
  const { status, before, points, mixedTimeZones } = data;
  const zone = mixedTimeZones && text.newZone;
  if (period === "today")
    return (
      <Notice>
        {text.todaySoFar} {zone}
      </Notice>
    );
  if (status === "ready")
    return (
      !before && (
        <Notice>
          {text.notCompared} {zone}
        </Notice>
      )
    );
  const missing = points.filter(({ visits }) => visits === null).length;
  const say = period === "year" ? text.missingMonths : text.missingDays;
  return (
    <Notice tone="waiting" title={text.missing}>
      {missing > 0 ? say(missing, points.length) : text.missingParts} {data.now && text.tooLow}{" "}
      {zone}
    </Notice>
  );
}

interface NumbersProps {
  data: Visits;
  now: NonNullable<Visits["now"]>;
  period: VisitPeriod;
}

type Ranking = Visits["pages"];

/** Puts those without a name where their number belongs. The rest of a long list stays at its end. */
const withNameless = (items: Ranking, label: string, count: number | null) => [
  ...[
    ...items.filter(({ name }) => name),
    ...(count !== null && count > 0 ? [{ name: label, count }] : []),
  ].toSorted((a, b) => b.count - a.count),
  ...items.filter(({ name }) => !name),
];

function Numbers({ data, now, period }: NumbersProps) {
  const text = useWords(words);
  const time = useWords(timeWords);
  const { number } = useFormat();
  const { language } = useUi();
  const label = usePointName(period === "year" ? "month" : "day");
  const change = useChange();
  const { before, points, pages, websites, countries, direct, unknownCountry } = data;
  const regions = new Intl.DisplayNames(language, { type: "region" });
  const perVisit = ({ views, visits }: typeof now) =>
    visits > 0
      ? (views / visits).toLocaleString(language, { maximumFractionDigits: 1 })
      : undefined;
  const earlierPerVisit = before && perVisit(before);
  const list = (title: string, items: Ranking) =>
    items.length > 0 && (
      <Bars
        title={title}
        format={number}
        items={items.map(({ name, count }) => ({ label: name || text.other, value: count }))}
      />
    );
  return (
    <>
      <Figures>
        {(["visits", "views"] as const).map((which) => (
          <Figure
            key={which}
            label={text[which]}
            value={number(now[which])}
            change={change(now[which], before?.[which])}
          >
            {before?.[which] === 0 && <Earlier>{text.before(number(0))}</Earlier>}
          </Figure>
        ))}
        {now.visits > 0 && (
          <Figure label={text.perVisit} value={perVisit(now)}>
            {earlierPerVisit && <Earlier>{text.before(earlierPerVisit)}</Earlier>}
          </Figure>
        )}
      </Figures>
      {points.length > 1 && (
        <LineChart
          title={text.overTime}
          format={number}
          names={{ value: time.these, ...(before && { before: time.before }) }}
          points={points.map(({ day, visits, before: earlier }) => ({
            label: label(day),
            value: visits,
            before: earlier,
          }))}
        />
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {list(text.pages, pages)}
        {list(text.websites, withNameless(websites, text.direct, direct))}
        {list(
          text.countries,
          withNameless(
            countries.map(({ name, count }) => ({
              name: name === "T1" ? "Tor" : name && (regions.of(name) ?? name),
              count,
            })),
            text.unknown,
            unknownCountry,
          ),
        )}
      </div>
      <p className="text-muted-foreground max-w-prose">{text.help}</p>
    </>
  );
}

const Earlier = ({ children }: { children: string }) => (
  <p className="text-muted-foreground">{children}</p>
);
