import { dayOf } from "@repo/definition/values";
import { wireDate } from "@repo/definition/wire";
import { Calendar, Failed, Notice, type CalendarEvent } from "@repo/ui";
import { keepPreviousData, queryOptions, useQueries } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { api, type Question } from "../api.ts";
import { readMoment, readText } from "../fields/values.ts";
import { addDays, fromLocalInput, toLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { useClock, type Collection } from "../shell/site.ts";
import type { Row } from "./columns.tsx";
import { useDetails } from "./details.ts";
import type { RecordsAddress } from "./look.ts";
import { useCarry } from "./use-carry.ts";
import { isSetBySite } from "./use-record-form.ts";
import { words } from "./words.ts";

type Asked = Pick<Question<"records.list">, "collection" | "show" | "search" | "where" | "orderBy">;

/** More than anybody can read in a month. */
const mostEvents = 500;
const atOnce = 100;

/** Everything that fits, page after page, because a calendar has no second page. */
const allOf = (asked: Asked) =>
  queryOptions({
    queryKey: ["records.list", "calendar", asked],
    queryFn: async ({ signal }) => {
      const items: Row[] = [];
      const titles = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof api.call<"records.list">>> = await api.call(
          "records.list",
          { ...asked, limit: atOnce, cursor },
          { signal },
        );
        items.push(...page.items);
        titles.push(...page.titles);
        cursor = page.nextCursor;
      } while (cursor !== null && items.length < mostEvents);
      return { items, titles, isCut: cursor !== null };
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
  const now = useNow();
  const navigate = useNavigate();
  const { name, label, fields, can } = collection;
  const { carry, refusals } = useCarry(name);
  const detailsOf = useDetails(collection, times);
  const [start = "", end] = times;
  const isByDay = fields[start]?.kind === "date";
  const { day = dayOf(now, clock.timeZone), span = "week" } = address;

  /** On the clock of the site, as the value of the field. */
  const valueAt = (moment: string) =>
    isByDay
      ? moment.slice(0, 10)
      : wireDate(new Date(fromLocalInput(moment, clock) ?? Date.parse(moment)));
  // The weeks of a month begin before it and end after it.
  const [before, after] = isByDay || span === "month" ? [38, 38] : [7, 8];
  const from = valueAt(`${addDays(day, -before)}T00:00`);
  const until = valueAt(`${addDays(day, after)}T00:00`);
  const found = useQueries({
    queries: [
      { [start]: { gte: from, lt: until } },
      // What goes on has begun before.
      ...(end === undefined ? [] : [{ [start]: { lt: from }, [end]: { gte: from } }]),
    ].map((where) => ({
      ...allOf({ ...asked, where: { ...asked.where, ...where } }),
      placeholderData: keepPreviousData,
    })),
  });
  const rows = found.flatMap(({ data }) => data?.items ?? []);
  const titles = found.flatMap(({ data }) => data?.titles ?? []);

  const momentIn = ({ values }: Row, field: string | undefined) => {
    if (field === undefined) return undefined;
    if (isByDay) return readText(values[field]);
    const time = readMoment(values[field]);
    return time === undefined ? undefined : toLocalInput(time, clock);
  };
  const anHourAfter = (moment: string) =>
    toLocalInput((fromLocalInput(moment, clock) ?? 0) + 3_600_000, clock);
  const eventOf = (row: Row): CalendarEvent[] => {
    const begins = momentIn(row, start);
    if (!begins) return [];
    const ends = momentIn(row, end);
    const [detail] = detailsOf(row, titles);
    const lasts = isByDay
      ? {
          start: `${begins}T00:00`,
          // The last day counts too.
          end: `${addDays(ends && ends > begins ? ends : begins, 1)}T00:00`,
        }
      : { start: begins, end: ends && ends > begins ? ends : anHourAfter(begins) };
    return [
      {
        id: row.id,
        title: row.title || text.untitled,
        ...lasts,
        ...(detail && { detail }),
        ...(row.isWaiting && { tone: "waiting" }),
      },
    ];
  };
  const canChange =
    can.change && times.every((field) => fields[field] && !isSetBySite(fields[field]));
  const valuesAt = (at: Pick<CalendarEvent, "start" | "end">) => ({
    [start]: valueAt(at.start),
    // The end of a whole day is the midnight after it.
    ...(end !== undefined && { [end]: isByDay ? valueAt(at.start) : valueAt(at.end) }),
  });

  const error = found.find((query) => query.error && !query.data)?.error;
  if (error)
    return (
      <Failed
        error={error}
        onRetry={async () => {
          await Promise.all(found.map((query) => query.refetch()));
        }}
      />
    );
  return (
    <div className="grid gap-3">
      {found.some(({ data }) => data?.isCut) && (
        <Notice tone="waiting">{text.calendarCut(mostEvents)}</Notice>
      )}
      <Calendar
        key={refusals}
        label={label}
        isByDay={isByDay}
        view={{ day, span }}
        onView={onView}
        events={rows.flatMap(eventOf)}
        linkTo={linkTo}
        {...(canChange &&
          !isByDay && {
            onMove: async (event, to) => {
              const row = rows.find(({ id }) => id === event.id);
              if (row) await carry(row, valuesAt(to), text.isMoved(event.title));
            },
          })}
        {...(can.create && {
          onAdd: (at) => {
            navigate({
              to: "/records/$collection/new",
              params: { collection: name },
              search: { values: valuesAt(at) },
            }).catch(reportError);
          },
        })}
      />
    </div>
  );
}
