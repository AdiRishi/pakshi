import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

import type { Meaning } from "../meaning/meaning.ts";

/** What finds passages by what they mean. Their words are in the site's database. */
export class SearchIndex extends Context.Service<SearchIndex, { readonly meaning: Meaning }>()(
  "@repo/search/SearchIndex",
) {
  static readonly layer = (meaning: Meaning) => Layer.succeed(SearchIndex, { meaning });
}
