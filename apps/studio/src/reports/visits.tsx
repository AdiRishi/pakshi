import { Bars, Empty, Figure, Figures, LineChart, Loaded, useFormat, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";

import { ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { ChoosePeriod } from "./choose-time.tsx";
import { useChange, usePointName } from "./money-chart.tsx";
import { visitPeriods } from "./routes.ts";
import { words as timeWords } from "./time-words.ts";
import { words } from "./visit-words.ts";

const route = getRouteApi("/studio/visits");

export function VisitsPage() {
  const text = useWords(words);
  const { period = "month" } = route.useSearch();
  const navigate = route.useNavigate();
  const query = useQuery({
    ...ask("visits.look", { period }),
    refetchInterval: period === "today" ? 60_000 : false,
  });
  return (
    <Page title={usePageNames().visits}>
      <Loaded from={query}>
        {(data) => (
          <>
            <ChoosePeriod
              first={data.first}
              last={data.last}
              value={period}
              choices={visitPeriods.map((value) => ({ value, label: text.periods[value] }))}
              onChange={(next) => {
                navigate({ search: { period: next }, replace: true }).catch(reportError);
              }}
            />
            <p>{data.timeZone}</p>
            {data.status !== "ready" && <p>{text[data.status]}</p>}
            {data.now && (data.now.views ? <Numbers data={data} /> : <Empty title={text.none} />)}
          </>
        )}
      </Loaded>
    </Page>
  );
}

function Numbers({ data }: { data: Answer<"visits.look"> }) {
  const text = useWords(words);
  const time = useWords(timeWords);
  const { number } = useFormat();
  const { language } = useUi();
  const { period } = route.useSearch();
  const label = usePointName(period === "year" ? "month" : "day");
  const change = useChange();
  const { now, before, points, pages, websites, countries } = data;
  if (!now) return null;
  const regions = new Intl.DisplayNames(language, { type: "region" });
  const list = (title: string, items: typeof pages, nameOf = (name: string) => name) =>
    items.length > 0 && (
      <Bars
        title={title}
        format={number}
        items={items.map(({ name, count }) => ({
          label: name ? nameOf(name) : text.other,
          value: count,
        }))}
      />
    );
  return (
    <div className="grid gap-4">
      <Figures>
        <Figure
          label={text.visits}
          value={number(now.visits)}
          change={change(now.visits, before?.visits)}
        />
        <Figure
          label={text.views}
          value={number(now.views)}
          change={change(now.views, before?.views)}
        />
      </Figures>
      {points.length > 1 && points.every((point) => point.visits !== null) && (
        <LineChart
          title={text.overTime}
          format={number}
          names={{ value: time.these, ...(before && { before: time.before }) }}
          points={points.flatMap(({ day, visits, before: earlier }) =>
            visits === null
              ? []
              : [
                  {
                    label: label(day),
                    value: visits,
                    ...(earlier !== null && { before: earlier }),
                  },
                ],
          )}
        />
      )}
      <div className="grid gap-4 md:grid-cols-3">
        {list(text.pages, pages)}
        {list(text.websites, websites)}
        {list(text.countries, countries, (name) =>
          name === "T1" ? "Tor" : (regions.of(name) ?? name),
        )}
      </div>
      <p className="text-muted-foreground max-w-prose">{text.help}</p>
    </div>
  );
}
