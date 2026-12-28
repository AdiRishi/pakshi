import type { Json } from "@repo/definition/wire";

export type Where = Readonly<Record<string, Json>>;
export interface ListView {
  readonly q?: string | undefined;
  readonly show?: string | undefined;
  readonly where?: Where | undefined;
  readonly sort?: string | undefined;
}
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
