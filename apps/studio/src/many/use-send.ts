import type { Json } from "@repo/definition/wire";
import type { Action, Selected } from "@repo/ui";

import type { Collection } from "../shell/site.ts";
import type { Kept, ManyCall } from "./kept.ts";
import { useMany, type Job } from "./provider.tsx";

/** The Runtime refuses more. */
export const mostAtOnce = 5000;

/** The list that somebody chooses in, as the page shows it now. */
export interface ListNow {
  readonly collection: Pick<Collection, "name" | "label">;
  readonly area: Kept["area"];
  /** What the list was asked, without its page. */
  readonly asked: Readonly<Record<string, Json>>;
  /** How many it has on all of its pages, and which ones, as the Runtime counted them. */
  readonly total: number;
  readonly seen: string;
}

/**
 * What somebody chose, in the list as it was then. A question shows its number and sends exactly
 * this, whatever the page reads again while it is open.
 */
export type Choice = Selected & Pick<ListNow, "asked" | "total" | "seen">;
export type ManyActions = (choice: Choice) => readonly Action[];

export const choiceIn =
  ({ asked, total, seen }: ListNow, actions: ManyActions) =>
  (selected: Selected) =>
    actions({ ...selected, asked, total, seen });

function selectionOf({ selection, asked, total, seen }: Choice): Job<ManyCall>["selection"] {
  if (selection.kind === "matching") return { list: asked, total, seen, except: selection.except };
  const [first = "", ...others] = selection.ids;
  return { list: asked, ids: [first, ...others], seen };
}

/** Does something to what somebody chose, and then lets go of it. */
export function useSend({ collection, area }: Pick<ListNow, "collection" | "area">) {
  const { begin } = useMany();
  return async <Name extends ManyCall>(
    job: Pick<Job<Name>, "call" | "input" | "label"> & Partial<Pick<Job<Name>, "isForGood">>,
    choice: Choice,
  ) => {
    const { count, clear } = choice;
    const place = { list: collection.label, area, collection: collection.name, count };
    if (await begin({ isForGood: false, ...job, ...place, selection: selectionOf(choice) }))
      clear();
  };
}
