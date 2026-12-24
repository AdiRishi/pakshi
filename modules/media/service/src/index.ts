import type { DatabaseError, FileError } from "@pakshi/runtime";
import type { MediaUse, MediaView, PreviewImages } from "@repo/media-contract/site";
import type { SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export type { MediaUse, MediaView, PreviewImages } from "@repo/media-contract/site";

/** What a module does with files. Each condition is over its own tables, and gets a file's ID. */
export interface MediaUses {
  /** Makes a file public while it holds, unless it is private. */
  readonly public?: (file: SQLiteColumn) => SQL;
  /** Keeps a file from being deleted while it holds. A public one is always kept. */
  readonly needed: (file: SQLiteColumn) => SQL;
  /**
   * Names up to ten of the places that need a file, for staff who want to delete it. Media keeps
   * the file while there is one, so this can also name a place that the running release hides.
   */
  readonly find: (file: string) => Effect.Effect<readonly MediaUse[], Error>;
}

/** A file that a field is about to refer to. */
export interface WantedFile {
  readonly id: string;
  /** The types that the field takes, as in HTML. Any type without it. */
  readonly accept?: readonly string[];
  /** Whether the field is for private files. The two never mix. */
  readonly private?: boolean;
}

/** The library, for modules that show images or hand out files. */
export class Media extends Context.Service<
  Media,
  {
    /** The IDs of those that the library does not have, or that do not suit their field. */
    readonly missing: (
      wanted: readonly WantedFile[],
    ) => Effect.Effect<ReadonlySet<string>, DatabaseError>;
    /**
     * Holds while the library has all of these and they suit their fields. Add it to the write that refers to them,
     * because staff can delete a file after `missing` has looked for it.
     */
    readonly present: (wanted: readonly WantedFile[]) => SQL;
    /**
     * What a page needs to show these, in the order of the IDs. It leaves out private files. The
     * caller makes the rest public with `uses`.
     */
    readonly views: (ids: readonly string[]) => Effect.Effect<readonly MediaView[], DatabaseError>;
    /** Small copies to embed in one private page, up to a fixed total size. */
    readonly preview: (
      ids: readonly string[],
    ) => Effect.Effect<PreviewImages, DatabaseError | FileError>;
    /** Says what the module does with files. Call it once, while the module is built. */
    readonly uses: (uses: MediaUses) => void;
  }
>()("media/Media") {}
