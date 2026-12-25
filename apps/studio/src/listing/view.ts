import type { Json } from "@repo/definition/wire";
import * as z from "zod/mini";

/** What a list shows. It is in the address, so that Back and a shared link show the same. */
const Search = z.object({
  q: z.catch(z.optional(z.string()), undefined),
  show: z.catch(z.optional(z.string()), undefined),
  where: z.catch(z.optional(z.record(z.string(), z.json())), undefined),
  /** The name of a column, with a minus in front to start with the last. */
  sort: z.catch(z.optional(z.string()), undefined),
});
export type Where = Readonly<Record<string, Json>>;
export interface ListView {
  readonly q?: string | undefined;
  readonly show?: string | undefined;
  readonly where?: Where | undefined;
  readonly sort?: string | undefined;
}
export const readView = (search: z.input<typeof Search>): ListView => Search.parse(search);

export const pageSize = 50;

/** How the calls for lists want it. */
export function listingOf({ q, where, sort }: ListView) {
  const isDown = sort?.startsWith("-") ?? false;
  return {
    search: q?.trim() || null,
    where: where ?? {},
    orderBy: sort
      ? [[isDown ? sort.slice(1) : sort, isDown ? ("desc" as const) : ("asc" as const)] as const]
      : [],
  };
}

export type ChangeView = (change: Partial<ListView>) => void;
