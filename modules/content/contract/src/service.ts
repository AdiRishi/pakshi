import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Entry } from "./types.ts";

/**
 * Provided by the Content module, for modules whose records point at published entries.
 * It answers in the default language and leaves out whatever a visitor could not see.
 */
export class PublishedEntries extends Context.Service<
  PublishedEntries,
  {
    readonly get: (
      collection: string,
      ids: readonly string[],
    ) => Effect.Effect<readonly Entry[], Error>;
    /** Up to 50 titles in order, for the given IDs or for entries whose title has the text. */
    readonly titles: (
      collection: string,
      choice: { readonly ids: readonly string[] } | { readonly search: string },
    ) => Effect.Effect<readonly { readonly id: string; readonly title: string }[], Error>;
  }
>()("content/PublishedEntries") {}
