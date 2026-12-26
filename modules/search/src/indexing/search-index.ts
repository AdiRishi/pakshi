import { Database } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Meaning } from "../meaning/meaning.ts";

interface Parts {
  /** The passages and their words, in the site's database. */
  readonly passages: Database["Service"];
  readonly meaning: Meaning;
}

/** What visitors can find. */
export class SearchIndex extends Context.Service<SearchIndex, Parts>()("@repo/search/SearchIndex") {
  static readonly layer = (meaning: Meaning) =>
    Layer.effect(
      SearchIndex,
      Effect.map(Database, (passages) => ({ passages, meaning })),
    );
}
