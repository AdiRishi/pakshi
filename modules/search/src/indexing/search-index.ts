import type { D1Database } from "@cloudflare/workers-types";
import { Database } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";

import type { Meaning } from "../meaning/meaning.ts";

interface Parts {
  /** The passages and their words. */
  readonly passages: Database["Service"];
  readonly meaning: Meaning;
}

/** What visitors can find. A Runtime whose site never had a search has `null`. */
export class SearchIndex extends Context.Service<SearchIndex, Parts | null>()(
  "@repo/search/SearchIndex",
) {
  static readonly layer = (database: D1Database, meaning: Meaning) =>
    Layer.effect(
      SearchIndex,
      Effect.map(Database, (passages) => ({ passages, meaning })),
    ).pipe(Layer.provide(Database.layer(database)));

  static readonly none = Layer.succeed(SearchIndex, null);
}

export const openIndex = Effect.filterOrElse(SearchIndex, Predicate.isNotNull, () =>
  Effect.die(new Error("This Runtime has no search index yet. Deploy the site again.")),
);
