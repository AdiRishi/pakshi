import type { FieldDefinition } from "@repo/definition";
import { dayOf } from "@repo/definition/values";
import type { Filter, SavedView, SearchFound } from "@repo/ui";

import { api } from "../api.ts";
import { nameOf } from "../fields/describe.ts";
import { addDays } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { mainFilter } from "../listing/main-filter.ts";
import { nameOfPerson } from "../people/data.ts";
import { useClock, useSite, type Collection } from "../shell/site.ts";
import { nothing } from "./view.ts";
import { words } from "./words.ts";

/** Whom something can belong to. Two people can have the same name, and never the same address. */
export const searchPeople: SearchFound = async (text, options) => {
  const { items } = await api.call(
    "accounts.list",
    { search: text.trim() || null, cursor: null },
    options,
  );
  return {
    items: items.map((person) => ({
      value: person.id,
      label: nameOfPerson(person),
      ...(person.name && { hint: person.email }),
    })),
    hasMore: false,
  };
};

/** Gives a function that searches what a reference can point at. */
export function useChoices({ name }: Pick<Collection, "name">) {
  const [language] = useSite().languages;
  return (to: string): SearchFound =>
    async (text, options) => {
      const input = { collection: name, to, language, search: text.trim() || null };
      const found = await api.call("records.choices", input, options);
      const items = found.map(({ id, title }) => ({ value: id, label: title }));
      return { items, hasMore: false };
    };
}

const firstOfMonth = (day: string, months: number) => {
  const date = new Date(`${day.slice(0, 7)}-01T00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
};

function usePeriods() {
  const text = useWords(words);
  const clock = useClock();
  const today = dayOf(useNow(), clock.timeZone);
  const quarter = firstOfMonth(today, -((Number(today.slice(5, 7)) - 1) % 3));
  const ended = [
    {
      label: text.lastMonth,
      days: [firstOfMonth(today, -1), addDays(firstOfMonth(today, 0), -1)],
    },
    { label: text.lastQuarter, days: [firstOfMonth(quarter, -3), addDays(quarter, -1)] },
    { label: text.thisYear, days: [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`] },
  ] as const;
  return {
    past: [{ label: text.lastWeek, days: [addDays(today, -6), today] }, ...ended] as const,
    any: [
      { label: text.today, days: [today, today] },
      { label: text.nextWeek, days: [today, addDays(today, 6)] },
      ...ended,
    ] as const,
  };
}

/** Everything that a list can be narrowed down by, except for what the lists above it say already. */
export function useFilters(collection: Collection): readonly Filter[] {
  const text = useWords(words);
  const periods = usePeriods();
  const choices = useChoices(collection);
  const { fields, filters, owned, made } = collection;
  const main = mainFilter(collection)?.[0];

  const filterOf = (name: string, field: FieldDefinition): Filter | undefined => {
    const own = { name, label: nameOf(name, field) };
    const empty =
      "optional" in field && field.optional ? [{ value: nothing, label: text.isEmpty }] : [];
    switch (field.kind) {
      case "select":
        return {
          ...own,
          kind: "choice",
          choices: [...field.options.map((value) => ({ value, label: value })), ...empty],
        };
      case "boolean":
        return {
          ...own,
          kind: "choice",
          choices: [
            { value: "true", label: text.yes },
            { value: "false", label: text.no },
          ],
        };
      case "date":
      case "datetime":
        return { ...own, kind: "days", presets: periods.any };
      case "money":
        return { ...own, kind: "amount", currency: field.currency };
      case "number":
        return { ...own, kind: "number" };
      case "reference":
        return { ...own, kind: "pick", search: choices(field.to) };
      default:
        return undefined;
    }
  };
  return [
    ...Object.entries(fields).flatMap(([name, field]) =>
      name === main || !filters.includes(name) ? [] : (filterOf(name, field) ?? []),
    ),
    ...(owned
      ? [{ name: "accountId", label: text.belongsTo, kind: "pick", search: searchPeople } as const]
      : []),
    {
      name: "createdAt",
      label: made === "form" ? text.sent : text.added,
      kind: "days",
      presets: periods.past,
    },
  ];
}

interface List extends SavedView {
  /** What the server narrows it by, beside what somebody filters. */
  readonly where: NonNullable<Collection["waiting"]>;
}

/**
 * The lists above the table, in the order of work: what waits, the other states, and all. The
 * deleted ones are only there while somebody looks at them.
 */
export function useLists(
  collection: Collection,
  waitingCount: number | undefined,
  isDeleted: boolean,
): readonly List[] {
  const text = useWords(words);
  const { waiting } = collection;
  const [name, field] = mainFilter(collection) ?? [];
  const waits = waiting && name !== undefined ? waiting[name] : undefined;
  const states = field?.options.filter((option) => option !== waits) ?? [];
  return [
    ...(waiting
      ? [
          {
            id: "waiting",
            name: field?.options.find((option) => option === waits) ?? text.waiting,
            count: waitingCount || undefined,
            empty: { title: text.waitingDone },
            view: {},
            where: waiting,
          },
        ]
      : []),
    ...(name === undefined
      ? []
      : states.map((option) => ({
          id: `is ${option}`,
          name: option,
          view: {},
          where: { [name]: option },
        }))),
    { id: "all", name: text.all, view: {}, where: {} },
    ...(isDeleted
      ? [
          {
            id: "deleted",
            name: text.deleted,
            view: {},
            empty: { title: text.deletedNone, text: text.deletedWhy },
            where: {},
          },
        ]
      : []),
  ];
}
