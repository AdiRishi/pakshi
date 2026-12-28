import type { AiSearchInstance } from "@cloudflare/workers-types";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

export interface SearchBinding extends Pick<AiSearchInstance, "search"> {
  readonly items: Pick<AiSearchInstance["items"], "upload" | "list" | "delete">;
}

export class SearchIndex extends Context.Service<SearchIndex, SearchBinding | null>()(
  "@repo/search/SearchIndex",
) {
  static readonly layer = (instance?: SearchBinding) =>
    Layer.succeed(SearchIndex, instance ?? null);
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
