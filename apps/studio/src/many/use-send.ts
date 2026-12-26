import type { Json } from "@repo/definition/wire";
import type { Selected } from "@repo/ui";

import type { Collection } from "../shell/site.ts";
import type { Kept, ManyCall } from "./kept.ts";
import { useMany, type Job } from "./provider.tsx";

/** The list that somebody chose in. */
export interface ChosenIn {
  readonly collection: Collection;
  readonly area: Kept["area"];
  /** What the list was asked, without its page. */
  readonly asked: Readonly<Record<string, Json>>;
  /** How many it has on all of its pages. */
  readonly total: number;
}

/** Does something to what somebody chose, and then lets go of it. */
export function useSend({ collection, area, asked, total }: ChosenIn) {
  const { begin } = useMany();
  return async <Name extends ManyCall>(
    job: Pick<Job<Name>, "call" | "input" | "label">,
    { selection, count, clear }: Selected,
  ) => {
    const place = { list: collection.label, area, collection: collection.name, count };
    if (selection.kind === "matching") {
      const { except } = selection;
      await begin({ ...job, ...place, selection: { list: asked, total, except } });
    } else {
      const [first, ...others] = selection.ids;
      if (first === undefined) return;
      await begin({ ...job, ...place, selection: { list: asked, ids: [first, ...others] } });
    }
    clear();
  };
}
