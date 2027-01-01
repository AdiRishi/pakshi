import { dayOf } from "@repo/definition/time";
import { usageDays } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";
import { Loaded, Notice, SelectField, useNow, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";

import { api, meQuery, type Answer } from "../api.ts";
import { useTableRoom } from "../components/use-width.ts";
import { useWords } from "../i18n/words.ts";
import { useMe } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { NotRefreshed, useRefresh } from "./refresh.tsx";
import { words } from "./usage-words.ts";

const route = getRouteApi("/studio/usage");
type Report = Answer<"staff.usage">;
type Meter = Report["meters"][number];
const periods = ["today", "latestCompleted", "previousCompleted"] as const;
const columns = [...periods, "change"] as const;
type Column = (typeof columns)[number];

export function UsagePage() {
  const text = useWords(words);
  const { usage } = usePageNames();
  const { language, explain } = useUi();
  const { days = usageDays.default } = route.useSearch();
  const navigate = route.useNavigate();
  const { id, accessRevision } = useMe();
  const canRead = useQuery(meQuery).data?.canReadUsage === true;
  const { data, error, refetch } = useQuery({
    queryKey: ["staff.usage", id, accessRevision, days],
    enabled: canRead,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      try {
        return await api.call("staff.usage", { days }, { signal });
      } catch (error) {
        // Replace the cached report on loss of access, even if the next refresh fails.
        if (
          error instanceof StaffRefusal &&
          ["not_allowed", "signed_out", "second_step"].includes(error.code)
        )
          return null;
        throw error;
      }
    },
  });
  const refresh = useRefresh(refetch);
  if (!canRead || data === null) return <NotFound />;
  const stamp = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  const time = (at: number) => `${stamp.format(at)} UTC`;
  const since = data && time(data.today.until - 1);

  return (
    <Page title={usage} facts={since && text.refreshed(since)} actions={[refresh]}>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <div className="w-56">
          <SelectField
            label={text.compare}
            value={String(days)}
            choices={Array.from({ length: usageDays.maximum }, (_, i) => ({
              value: String(i + 1),
              label: text.days(i + 1),
            }))}
            onChange={(value) => {
              if (value)
                navigate({ search: { days: Number(value) }, replace: true }).catch(reportError);
            }}
          />
        </div>
        <div className="text-muted-foreground flex-1 basis-72 text-pretty">
          <p>{text.explanation}</p>
          <p>{text.estimates}</p>
          {data?.turnstile && (
            <p>
              {text.protection} {data.turnstile.join(", ")}.
            </p>
          )}
        </div>
      </div>
      {since && error && <NotRefreshed why={explain(error)} since={since} />}
      <Loaded from={{ data, error, refetch }}>
        {(report) => <Measurements report={report} time={time} />}
      </Loaded>
    </Page>
  );
}

function Measurements({ report, time }: { report: Report; time: (at: number) => string }) {
  const text = useWords(words);
  const { language } = useUi();
  const wide = useTableRoom();
  const dates = new Intl.DateTimeFormat(language, { timeZone: "UTC", dateStyle: "medium" });
  const today = dayOf(useNow(), "UTC") === dayOf(report.today.since, "UTC");
  const header = (period: Column) => {
    if (period === "change") return text.change;
    const { since, until } = report[period];
    return (
      <>
        {period === "today" && !today ? text.open : text[period]}
        <span className="text-muted-foreground block text-xs font-normal">
          {dates.formatRange(since, until - 1)}
        </span>
      </>
    );
  };
  const { currency, restoredAt } = report;
  const noComparison = <span className="text-muted-foreground">{text.noChange}</span>;
  const missing = (meter: Meter) =>
    periods.every((period) => meter[period].coverage === "unavailable");
  const rows = report.meters
    .toSorted((a, b) => Number(missing(a)) - Number(missing(b)))
    .map((meter) => ({
      id: meter.meter,
      label: text.labels.get(meter.meter) ?? meter.label,
      cell: (column: Column) => {
        if (column !== "change")
          return <Reading value={meter[column]} unit={meter.unit} time={time} />;
        const { change } = meter;
        if (!change) return noComparison;
        return (
          <>
            <Quantity value={change} unit={meter.unit} />
            {change.amount !== null && (
              <p>
                {change.amount} {currency}
              </p>
            )}
          </>
        );
      },
    }));
  rows.push({
    id: "subtotal",
    label: text.subtotal,
    cell: (column) => {
      if (column === "change") return noComparison;
      const { subtotal } = report[column];
      if (!subtotal) return <span className="text-muted-foreground">{text.noEstimate}</span>;
      return (
        <>
          <p>
            {subtotal.amount} {currency}
          </p>
          <Coverage partial={subtotal.partial} stale={subtotal.stale} />
        </>
      );
    },
  });

  return (
    <>
      {restoredAt !== null && <Notice tone="waiting">{text.restored(time(restoredAt))}</Notice>}
      <div className="ui-panel ui-list wrap-anywhere tabular-nums">
        {wide ? (
          <table className="w-full table-fixed text-end [&_:is(td,th)]:px-3 [&_:is(td,th)]:py-3 [&_:is(td,th)]:align-top [&_th]:text-start">
            <thead className="bg-canvas">
              <tr>
                <th scope="col">{text.measured}</th>
                {columns.map((column) => (
                  <th scope="col" key={column} className="text-end!">
                    {header(column)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ id, label, cell }) => (
                <tr key={id} className="border-border border-t">
                  <th scope="row">{label}</th>
                  {columns.map((column) => (
                    <td key={column}>{cell(column)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <ul className="divide-border divide-y">
            {rows.map(({ id, label, cell }) => (
              <li key={id} className="p-(--ui-inset)">
                <h2>{label}</h2>
                <dl className="mt-3 grid gap-3">
                  {columns.map((column) => (
                    <div key={column} className="grid grid-cols-2 gap-2">
                      <dt>{header(column)}</dt>
                      <dd className="text-end">{cell(column)}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function Coverage({ partial, stale, gap }: { partial: boolean; stale: boolean; gap?: boolean }) {
  const text = useWords(words);
  if (!partial && !stale && !gap) return null;
  return (
    <p className="text-warning">
      {[partial && text.partial, stale && text.stale, gap && text.gap].filter(Boolean).join(", ")}
    </p>
  );
}

function Quantity({
  value,
  unit,
}: {
  value: Meter["today"] | NonNullable<Meter["change"]>;
  unit: string;
}) {
  const text = useWords(words);
  const { language } = useUi();
  const forms = text.units.get(unit);
  const number = (count: number) => {
    const shown = count.toLocaleString(language, {
      signDisplay: "amount" in value ? "exceptZero" : "auto",
    });
    const label = forms?.[Math.abs(count) === 1 ? 0 : 1] ?? unit;
    return `${shown} ${label}`;
  };
  if ("total" in value) return value.total === null ? null : <p>{number(value.total)}</p>;
  return (
    <>
      {value.current !== null && (
        <p>
          {text.current} {number(value.current)}
        </p>
      )}
      {value.peak !== null && (
        <p>
          {text.peak} {number(value.peak)}
        </p>
      )}
      {"byteMilliseconds" in value && value.byteMilliseconds !== null && (
        <p>
          {value.byteMilliseconds} {text.integral}
        </p>
      )}
    </>
  );
}

function Reading({
  value,
  unit,
  time,
}: {
  value: Meter["today"];
  unit: string;
  time: (at: number) => string;
}) {
  const text = useWords(words);
  const { coverage, estimate, observedAt } = value;
  return (
    <>
      {coverage === "unavailable" ? (
        <span className="text-muted-foreground">{text.unavailable}</span>
      ) : (
        <Quantity value={value} unit={unit} />
      )}
      <Coverage partial={coverage === "partial"} stale={value.stale} gap={value.gap !== null} />
      {estimate ? (
        <p>
          {estimate.amount} {estimate.currency}
        </p>
      ) : (
        coverage !== "unavailable" && <p className="text-muted-foreground">{text.noEstimate}</p>
      )}
      {observedAt !== null && (
        <p className="text-muted-foreground text-xs">{text.oldest(time(observedAt))}</p>
      )}
    </>
  );
}
