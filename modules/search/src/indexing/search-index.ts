import type { AiSearchInstance } from "@cloudflare/workers-types";
import { Call, hash } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

export const searchTimeout = 2000;

export interface SearchBinding {
  search(
    input: Parameters<AiSearchInstance["search"]>[0],
    deadline?: number,
  ): ReturnType<AiSearchInstance["search"]>;
  readonly items: Pick<AiSearchInstance["items"], "upload" | "list" | "delete">;
}

interface LiveIndex {
  readonly instance: SearchBinding;
  readonly pages: ReturnType<typeof pagesFor>;
  readonly writer: Semaphore.Semaphore;
}

export class SearchIndex extends Context.Service<SearchIndex, LiveIndex | null>()(
  "@repo/search/SearchIndex",
) {
  static readonly layer = (instance?: SearchBinding) =>
    Layer.effect(
      SearchIndex,
      Effect.gen(function* () {
        if (!instance) return null;
        return { instance, pages: pagesFor(instance), writer: yield* Semaphore.make(1) };
      }),
    );
}

export class SearchFailed extends Schema.TaggedError<
  SearchFailed,
  { readonly brand: unique symbol }
>()("SearchFailed", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

export const request = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new SearchFailed({ operation, cause }) });

export const keyFor = (id: string) => `pakshi-${id}.txt`;
export const passageId = (key: string) => /^pakshi-([a-f0-9]{64})\.txt$/u.exec(key)?.[1];

interface Page {
  readonly hits: readonly { id: string; score: number }[];
  readonly count: number;
}

const pageLifetime = 30_000;
const capacity = 128;

/** One site's provider pages. No visitor text, excerpts, filters or access decisions survive retrieval. */
function pagesFor(instance: SearchBinding) {
  const pages = new Map<string, { expires: number; result: Promise<Page> }>();
  const load = async (input: Parameters<SearchBinding["search"]>[0], deadline: number) => {
    const { chunks } = await instance.search(input, deadline);
    const hits = chunks.flatMap(({ item, score }) => {
      const id = passageId(item.key);
      return id && score >= 0.4 ? [{ id, score }] : [];
    });
    return { hits, count: chunks.length };
  };
  const get = Effect.fnUntraced(function* (
    input: Parameters<SearchBinding["search"]>[0],
    deadline: number,
  ) {
    const { number } = (yield* Call).release;
    const key = yield* hash(String(number), JSON.stringify(input));
    const now = yield* Clock.currentTimeMillis;
    const known = pages.get(key);
    if (known && now < known.expires)
      return yield* request("search published text", () => known.result);
    const result = load(input, deadline);
    pages.delete(key);
    pages.set(key, { expires: now + pageLifetime, result });
    if (pages.size > capacity) {
      const oldest = pages.keys().next().value;
      if (oldest !== undefined) pages.delete(oldest);
    }
    return yield* request("search published text", () => result).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          if (pages.get(key)?.result === result) pages.delete(key);
        }),
      ),
    );
  });
  return { get, clear: () => pages.clear() };
}
