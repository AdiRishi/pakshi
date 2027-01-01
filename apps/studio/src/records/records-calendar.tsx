import { zoned, startOfDay, dayText, addDays } from "@repo/definition/time";
import { wireDate } from "@repo/definition/wire";
import { Calendar, calendarDays, Failed, Notice, useUi, type CalendarEvent, toast } from "@repo/ui";
import { keepPreviousData, queryOptions, useQueries } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { api, type Question } from "../api.ts";
import { readMoment, readText } from "../fields/values.ts";
import { fromLocalInput, moveToMinute, toLocalInput } from "../format/clock.ts";
import { useWords } from "../i18n/words.ts";
import { useClock, type Collection } from "../shell/site.ts";
import type { Row } from "./columns.tsx";
import { canInList, canWith } from "./data.ts";
import { useDetails } from "./details.ts";
import type { RecordsAddress } from "./look.ts";
import { useCarry } from "./use-carry.ts";
import { isSetBySite } from "./use-record-form.ts";
import { words } from "./words.ts";

type Asked = Pick<Question<"records.list">, "collection" | "show" | "search" | "where" | "orderBy">;

/** More than anybody can read in a month. */
const mostEvents = 1000;
const atOnce = 100;

/** Everything that fits, page after page, because a calendar has no second page. */
const allOf = (asked: Asked) =>
  queryOptions({
    queryKey: ["records.list", "calendar", asked],
    queryFn: async ({ signal }) => {
      const items: Row[] = [];
      const titles = [];
      let total = 0;
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof api.call<"records.list">>> = await api.call(
          "records.list",
          { ...asked, limit: atOnce, cursor, total: cursor === null },
          { signal },
        );
        items.push(...page.items);
        titles.push(...page.titles);
        total = page.total ?? total;
        cursor = page.nextCursor;
      } while (cursor !== null && items.length < mostEvents);
      return { items, titles, total };
    },
  });

interface RecordsCalendarProps {
  collection: Collection;
  /** The field with the beginning, and perhaps one with the end. */
  times: readonly string[];
  asked: Asked;
  address: RecordsAddress;
  onView: (view: Pick<RecordsAddress, "day" | "span">) => void;
  linkTo: (row: Pick<Row, "id">) => ReactElement;
}

/** Records on the days or at the times that a field of theirs has. */
export function RecordsCalendar(props: RecordsCalendarProps) {
  const { collection, times, asked, address, onView, linkTo } = props;
  const text = useWords(words);
  const clock = useClock();

  const navigate = useNavigate();
  const { name, label, fields, can } = collection;
  const carry = useCarry(collection);
  const { language, texts, explain } = useUi();
  const detailsOf = useDetails(collection, times);
  const [start = "", end] = times;
  const isByDay = fields[start]?.kind === "date";
  const { day = clock.today } = address;
  const exclusive = collection.exclusiveEnds?.some(
    ([first, last]) => first === start && last === end,
  );
  const span = isByDay ? "month" : (address.span ?? "week");

  const boundary = (date: string) =>
    isByDay ? date : wireDate(new Date(startOfDay(date, clock.timeZone)));
  const days = calendarDays({ day, span }, language);
  const from = boundary(days[0] ?? day);
  const until = boundary(addDays(days.at(-1) ?? day, 1));
  const found = useQueries({
    queries: [
      { [start]: { gte: from, lt: until } },
      // What goes on has begun before.
      ...(end === undefined
        ? []
        : [{ [start]: { lt: from }, [end]: exclusive || !isByDay ? { gt: from } : { gte: from } }]),
    ].map((where) => ({
      ...allOf({ ...asked, where: { ...asked.where, ...where }, orderBy: [[start, "asc"]] }),
      placeholderData: keepPreviousData,
    })),
  });
  const momentIn = ({ values }: Row, field: string | undefined) => {
    if (field === undefined) return undefined;
    if (isByDay) return readText(values[field]);
    const time = readMoment(values[field]);
    return time === undefined ? undefined : toLocalInput(time, clock);
  };
  const all = found.flatMap(({ data }) => data?.items ?? []);
  const inside = found[0]?.data;
  // They come in the order of their time, so only the day of the last one can lack some.
  const last = inside && inside.total > inside.items.length ? inside.items.at(-1) : undefined;
  const cutDay = last && momentIn(last, start)?.slice(0, 10);
  const rows = all.filter((row) => cutDay === undefined || (momentIn(row, start) ?? "") < cutDay);
  const more = (inside?.total ?? 0) - (inside?.items.length ?? 0) + all.length - rows.length;
  const titles = found.flatMap(({ data }) => data?.titles ?? []);

  const eventOf = (row: Row): CalendarEvent[] => {
    const begins = momentIn(row, start);
    if (!begins) return [];
    const ends = momentIn(row, end);
    const [detail] = detailsOf(row, titles);
    const from = readMoment(row.values[start]);
    const until = end && readMoment(row.values[end]);
    const crossesChange =
      from !== undefined &&
      typeof until === "number" &&
      zoned(from, clock.timeZone).offset !== zoned(until, clock.timeZone).offset;
    const last = ends && ends > begins ? ends : begins;
    const lasts = isByDay
      ? {
          start: `${begins}T00:00`,
          end: `${exclusive && last > begins ? last : addDays(last, 1)}T00:00`,
        }
      : {
          start: begins,
          end:
            ends && ends > begins
              ? ends
              : Temporal.PlainDateTime.from(begins)
                  .add({
                    minutes:
                      from !== undefined && typeof until === "number" && until > from
                        ? Math.ceil((until - from) / 60000)
                        : 60,
                  })
                  .toString({ smallestUnit: "minute" }),
        };
    return [
      {
        id: row.id,
        title: row.title || text.untitled,
        ...lasts,
        ...(detail && { detail }),
        ...(row.isWaiting && { tone: "waiting" }),
        isFixed: crossesChange || !canWith(collection, row).change,
      },
    ];
  };
  const canChange =
    canInList(collection).change &&
    times.every((field) => fields[field] && !isSetBySite(fields[field]));
  const valuesAt = (at: Pick<CalendarEvent, "start" | "end">, row?: Row, stretched = false) => {
    if (isByDay) {
      const day = at.start.slice(0, 10);
      return {
        [start]: day,
        ...(end !== undefined && { [end]: exclusive ? addDays(day, 1) : day }),
      };
    }
    const read = (field: string, local: string) => {
      const original = row && readMoment(row.values[field]);
      return original === undefined
        ? fromLocalInput(local, clock)
        : moveToMinute(original, local, clock);
    };
    const first = read(start, at.start);
    const saveEnd =
      end !== undefined && (!row || stretched || readMoment(row.values[end]) !== undefined);
    const last = saveEnd ? read(end, at.end) : undefined;
    if (first === undefined || (saveEnd && (last === undefined || last <= first))) {
      toast.error(text.invalidTime);
      return undefined;
    }
    return {
      [start]: wireDate(new Date(first)),
      ...(saveEnd && last !== undefined && { [end]: wireDate(new Date(last)) }),
    };
  };

  const error = found.find((query) => query.error)?.error;
  const retry = async () => {
    await Promise.all(found.map((query) => query.refetch()));
  };
  // Days without events would look free, although nobody knows whether they are.
  if (error && (!rows.length || found.some(({ data }) => !data)))
    return <Failed error={error} onRetry={retry} />;
  return (
    <div className="grid gap-3">
      {error && (
        <Notice tone="bad" actions={[{ label: texts.tryAgain, onAction: retry }]}>
          {explain(error)}
        </Notice>
      )}
      {cutDay !== undefined && (
        <Notice
          tone="waiting"
          actions={[
            {
              label: text.calendarMore(more),
              link: (
                <Link
                  to="/records/$collection"
                  params={{ collection: name }}
                  search={{
                    ...address,
                    list: "all",
                    look: "table",
                    filters: {
                      ...address.filters,
                      [start]: { days: [cutDay, days.at(-1) ?? null] },
                    },
                  }}
                />
              ),
            },
          ]}
        >
          {text.calendarCut(dayText(cutDay, language, clock.today))}
        </Notice>
      )}
      <Calendar
        label={label}
        isByDay={isByDay}
        view={{ day, span }}
        onView={onView}
        events={rows.flatMap(eventOf)}
        isLoading={found.some(({ data, isPlaceholderData }) => !data || isPlaceholderData)}
        canStretch={end !== undefined}
        linkTo={linkTo}
        {...(canChange &&
          !isByDay && {
            onMove: async (event, to) => {
              const row = rows.find(({ id }) => id === event.id);
              if (!row) return;
              const stretched = to.start === event.start && to.end !== event.end;
              const values = valuesAt(to, row, stretched);
              if (values) await carry(row, values, text.isMoved(event.title));
            },
          })}
        {...(can.create && {
          onAdd: (at) => {
            const values = valuesAt(at);
            if (!values) return;
            navigate({
              to: "/records/$collection/new",
              params: { collection: name },
              search: { values },
            }).catch(reportError);
          },
        })}
      />
    </div>
  );
}
