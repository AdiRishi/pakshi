import { labelOf, type FieldDefinition } from "@repo/definition";
import type { Filter, SearchFound } from "@repo/ui";

import { api } from "../api.ts";
import type { Editing } from "../fields/editing.ts";
import { useWords } from "../i18n/words.ts";
import { nameOfPerson } from "../people/data.ts";
import { useSite, type Collection } from "../shell/site.ts";
import { nothing, takesOne } from "./address.ts";
import { anyPeriods, pastPeriods, type Period } from "./periods.ts";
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
      const hint = person.name && (person.email ?? person.phone);
      return { value: person.id, label: nameOfPerson(person), ...(hint && { hint }) };
    }),
    hasMore: false,
  };
};

/** Which part of the server answers for a collection. */
export type ListArea = Editing["area"];

/** Searches a collection for what somebody can get access to, or for what a person is given. */
export const searchEntries =
  (collection: string): SearchFound =>
  async (text, options) => {
    const input = { collection, search: text.trim() || null };
    const found = await api.call("entries.find", input, options);
    return { items: found.map(({ id, title }) => ({ value: id, label: title })), hasMore: false };
  };

/** Gives a function that searches what a reference can point at. */
export function useChoices(name: string, area: ListArea) {
  const [language] = useSite().languages;
  return (to: string): SearchFound => {
    if (area === "accounts") return searchEntries(to);
    return async (text, options) => {
      const input = { to, language, search: text.trim() || null };
      const found =
        area === "audience"
          ? await api.call("studio.audience_choices", { audience: name, ...input }, options)
          : await api.call(`${area}.choices`, { collection: name, ...input }, options);
      const items = found.map(({ id, title }) => ({ value: id, label: title }));
      return { items, hasMore: false };
    };
  };
}

/** Days that people ask for often, as the presets of a filter. */
export function usePeriods() {
  const { periods } = useWords(words);
  const named = (names: readonly Period[]) =>
    names.map((value) => ({ value, label: periods[value] }));
  return { past: named(pastPeriods), any: named(anyPeriods) };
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
    const own = { name, label: labelOf(name, field), takesOne: takesOne(field) };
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
        return { ...own, kind: "number", decimals: field.decimals ?? 0 };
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
