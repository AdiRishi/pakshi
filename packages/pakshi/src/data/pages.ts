import { refuseToRun } from "@repo/module/site";

import { forThisRequest } from "../calling/context.ts";
import { RefusalError } from "../refusal.ts";
import type { Everything, Page } from "./reads.ts";

/** What a list takes of its options, whoever wrote them. */
export interface PageOptions {
  readonly limit?: number;
  readonly cursor?: string | null;
  readonly page?: number;
  readonly total?: boolean;
}
/** How much of a list to ask the Runtime for. */
export const listingOf = ({ limit, cursor, page, total }: PageOptions = {}) => ({
  limit: limit ?? refuseToRun("noLimit"),
  cursor: cursor ?? null,
  page: page ?? null,
  total: total ?? false,
  isAll: false,
});
type Listing = ReturnType<typeof listingOf>;

interface Answered<One> {
  readonly items: readonly One[];
  readonly nextCursor: string | null;
  readonly total: number | null;
}
/** The page that the Runtime answered with, without `total` unless somebody asked for it. */
export const showPage = <One, Total extends boolean>({
  items,
  nextCursor,
  total,
}: Answered<One>): Page<One, Total> =>
  // SAFETY: The Runtime counts them exactly when `total` is true.
  ({ items, nextCursor, ...(total !== null && { total }) }) as Page<One, Total>;

/** The most that `await` brings. More than that hardly fits on a page or into memory. */
const mostAwaited = 1000;
const atOnce = 250;

/** Every match of a list, for `await` or for a loop. `name` is what the message calls it. */
export function everything<One>(
  name: string,
  readPage: (listing: Listing) => Promise<Page<One, boolean>>,
): Everything<One> {
  // Nothing is read before somebody awaits it, and a function may return it without that.
  const read = forThisRequest(readPage);
  async function* loop() {
    let cursor: string | null = null;
    do {
      const page: Page<One, boolean> = await read({
        limit: atOnce,
        cursor,
        page: null,
        total: false,
        isAll: true,
      });
      yield* page.items;
      cursor = page.nextCursor;
    } while (cursor !== null);
  }
  async function collect() {
    const all: One[] = [];
    for await (const one of loop()) {
      if (all.length === mostAwaited)
        throw new RefusalError({
          code: "invalid",
          message: `${name} has more than 1,000 of these, and await brings no more.`,
          fix: "Loop over it with for await, or narrow it with where.",
        });
      all.push(one);
    }
    return all;
  }
  return {
    [Symbol.asyncIterator]: loop,
    // oxlint-disable-next-line unicorn/no-thenable -- `await all()` gives a list, as with a query.
    then: (use, fail) => collect().then(use, fail),
  };
}
