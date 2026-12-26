import type { FieldDefinition } from "@repo/definition";
import { dayOf } from "@repo/definition/values";
import type { Filter, SearchFound } from "@repo/ui";

import { api } from "../api.ts";
import { nameOf } from "../fields/describe.ts";
import { addDays } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { nameOfPerson } from "../people/data.ts";
import { useClock, useSite, type Collection } from "../shell/site.ts";
import { nothing, takesOne } from "./address.ts";
import { words } from "./words.ts";

/** Whom something can belong to. Two people can have the same name, so the address or the phone number stands beside it. */
export const searchPeople: SearchFound = async (text, options) => {
  const { items } = await api.call(
    "accounts.list",
    { search: text.trim() || null, cursor: null },
    options,
  );
  return {
    items: items.map((person) => {
      const { id, name, email, phone } = person;
      const hint = name && (email || phone);
      return { value: id, label: nameOfPerson(person), ...(hint && { hint }) };
    }),
    hasMore: false,
  };
};

/** Which part of the server answers for a collection. */
export type ListArea = "content" | "records";

/** Gives a function that searches what a reference can point at. */
export function useChoices(name: string, area: ListArea) {
  const [language] = useSite().languages;
  return (to: string): SearchFound =>
    async (text, options) => {
      const input = { collection: name, to, language, search: text.trim() || null };
      const found = await api.call(`${area}.choices`, input, options);
      const items = found.map(({ id, title }) => ({ value: id, label: title }));
      return { items, hasMore: false };
    };
}

const firstOfMonth = (day: string, months: number) => {
  const date = new Date(`${day.slice(0, 7)}-01T00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
};

/** Days that people ask for often. */
export function usePeriods() {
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
      { label: text.fromToday, days: [today, null] },
      { label: text.untilToday, days: [null, today] },
      { label: text.today, days: [today, today] },
      { label: text.nextWeek, days: [today, addDays(today, 6)] },
      ...ended,
    ] as const,
  };
}

/** A filter for each field that the server can compare. */
export function useFieldFilters(
  { name: collection, fields, filters }: Pick<Collection, "name" | "fields" | "filters">,
  area: ListArea,
): readonly Filter[] {
  const text = useWords(words);
  const periods = usePeriods();
  const choices = useChoices(collection, area);

  const filterOf = (name: string, field: FieldDefinition): Filter | undefined => {
    const own = { name, label: nameOf(name, field), takesOne: takesOne(field) };
    switch (field.kind) {
      case "select":
        return {
          ...own,
          kind: "choice",
          choices: field.options.map((value) => ({ value, label: value })),
          ...("optional" in field &&
            field.optional && { alone: { value: nothing, label: text.isEmpty } }),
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
  return Object.entries(fields).flatMap(([name, field]) =>
    filters.includes(name) ? (filterOf(name, field) ?? []) : [],
  );
}
