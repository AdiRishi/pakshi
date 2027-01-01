import type { AiSearchInstance } from "@cloudflare/workers-types";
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
        return { instance, writer: yield* Semaphore.make(1) };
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
