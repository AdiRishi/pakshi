import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Entry } from "./types.ts";

/**
 * Provided by the Content module, for modules whose records point at published entries.
 * It leaves out whatever a visitor could not see, except where it says so.
 */
export class PublishedEntries extends Context.Service<
  PublishedEntries,
  {
    /** Which of these IDs belong to an entry that is published, in any language. */
    readonly known: (
      collection: string,
      ids: readonly string[],
    ) => Effect.Effect<readonly string[], Error>;
    /** The entries in the default language. */
    readonly get: (
      collection: string,
      ids: readonly string[],
    ) => Effect.Effect<readonly Entry[], Error>;
    /**
     * Up to 50 titles in the default language and in order, for staff. A search finds what is
     * published. By ID, a withdrawn entry has the title it was last published with.
     */
    readonly titles: (
      collection: string,
      choice: { readonly ids: readonly string[] } | { readonly search: string },
    ) => Effect.Effect<
      readonly { readonly id: string; readonly title: string; readonly withdrawn?: boolean }[],
      Error
    >;
  }
>()("content/PublishedEntries") {}
