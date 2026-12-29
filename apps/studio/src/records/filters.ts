import type { Filter, SavedView } from "@repo/ui";

import type { Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { searchPeople, useFieldFilters, usePeriods } from "../lists/filters.ts";
import { mainFilter } from "../lists/main-filter.ts";
import { type Collection, useSite } from "../shell/site.ts";
import { words } from "./words.ts";

/** Everything that a list can be narrowed down by, except for what the lists above it say already. */
export function useFilters(collection: Collection): readonly Filter[] {
  const text = useWords(words);
  const { past } = usePeriods();
  const { owned, made } = collection;
  const inApp = useSite().accounts?.join === "app";
  const main = mainFilter(collection)?.[0];
  const ofFields = useFieldFilters(collection, "records");
  return [
    ...ofFields.filter(({ name }) => name !== main),
    ...(owned || (inApp && made === "form")
      ? [{ name: "accountId", label: text.belongsTo, kind: "pick", search: searchPeople } as const]
      : []),
    {
      name: "createdAt",
      label: made === "form" ? text.sent : text.added,
      kind: "days",
      presets: past,
    },
  ];
}

/** The list of what staff have to approve. */
export const reviewList = "for_review";

export interface List extends SavedView {
  readonly show: Question<"records.list">["show"];
  /** What the server narrows it by, beside what somebody filters. */
  readonly where: NonNullable<Collection["todo"]>;
}

/**
 * The lists above the table, in the order of work: what waits, the other states, and all. The
 * deleted ones are only there while somebody looks at them.
 */
export function useLists(
  collection: Collection,
  waiting: { readonly todo: number; readonly review: number } | undefined,
  isDeleted: boolean,
) {
  const text = useWords(words);
  const { todo } = collection;
  const [name, field] = mainFilter(collection) ?? [];
  const waits = todo && name !== undefined ? todo[name] : undefined;
  const states = field?.options.filter((option) => option !== waits) ?? [];
  const everything: List = { id: "all", name: text.all, show: "all", view: {}, where: {} };
  const lists: readonly List[] = [
    ...(collection.moderated
      ? [
          {
            id: reviewList,
            show: "for_review" as const,
            name: text.review,
            count: waiting?.review || undefined,
            empty: { title: text.reviewDone, text: text.reviewDoneWhy },
            view: {},
            where: {},
          },
        ]
      : []),
    ...(todo
      ? [
          {
            id: "waiting",
            show: "all" as const,
            name: field?.options.find((option) => option === waits) ?? text.waiting,
            count: waiting?.todo || undefined,
            empty: { title: text.waitingDone },
            view: {},
            where: todo,
          },
        ]
      : []),
    ...(name === undefined
      ? []
      : states.map((option) => ({
          id: `is ${option}`,
          show: "all" as const,
          name: option,
          view: {},
          where: { [name]: option },
        }))),
    everything,
    ...(isDeleted
      ? [
          {
            id: "deleted",
            show: "deleted" as const,
            name: text.deleted,
            view: {},
            empty: { title: text.deletedNone, text: text.deletedWhy },
            where: {},
          },
        ]
      : []),
  ];
  return { lists, everything };
}
