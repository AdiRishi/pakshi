import type { StoredFile, StoredImage } from "@repo/definition/wire";
import type { Call, Refusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

/** What a field accepts. */
export interface Accepts {
  /** An image must be one that a browser can show, and its size is read from it. */
  readonly image: boolean;
  /** MIME types, such as "application/pdf". Without them any type is fine. */
  readonly types?: readonly string[];
  readonly maxMb?: number;
}

/** What uses a file, such as one record of a collection. */
export interface FileOwner {
  readonly collection: string;
  /** Its ID, or that of a part of it, such as `<ID of the record>/<field>`. */
  readonly id: string;
  /** It wants the file to be there, and staff may still delete it, such as an earlier version. */
  readonly isWeak?: boolean;
}

/** A file as it is shown. */
export interface DescribedFile extends StoredFile, Pick<StoredImage, "width" | "height" | "focus"> {
  /** What a picture shows, by language, for a place that doesn't say it itself. */
  readonly alt: { readonly [language: string]: string };
  /** Whether it belongs to the website, and to no record, form or private field. */
  readonly isInLibrary: boolean;
  readonly addedAt: number;
  /** When somebody uploaded what is behind its ID now, or `null` if it is the first. */
  readonly replacedAt: number | null;
}

/** Photos and documents that staff and visitors upload. */
export class Files extends Context.Service<
  Files,
  {
    /**
     * Checks an upload and stores it. Nothing uses it yet, so it goes away after a day unless a
     * saved record names it in `use`.
     */
    readonly save: (file: File, accepts: Accepts) => Effect.Effect<string, Refusal>;
    /** Which of these came from the same upload, also if staff have replaced what is in one since. */
    readonly findSame: (file: File, among: readonly string[]) => Effect.Effect<readonly string[]>;
    /**
     * What is in a file that somebody has just uploaded, such as subtitles. `undefined` for
     * one that something uses already, because whoever names it may not be allowed to read it.
     */
    readonly readBytes: (id: string) => Effect.Effect<ArrayBuffer | undefined, never, Call>;
    /**
     * A part of a file, for work on one that doesn't fit into memory, such as a video of hours.
     * `undefined` if it is gone. The caller has checked who may read it.
     */
    readonly readPart: (
      id: string,
      part: { readonly offset: number; readonly length: number },
    ) => Effect.Effect<ReadableStream<Uint8Array> | undefined>;
    /**
     * Says which files an owner uses from now on, for the batch that saves it. A file that nothing
     * uses any more is deleted a day later. Restored references to erased uploads are ignored.
     * Other unknown IDs stop the batch with `RuleBroken` of the kind "foreign". `addresses` are
     * public addresses of files. An address that opens nothing counts for nothing.
     */
    readonly use: (
      owner: FileOwner,
      ids: readonly string[],
      addresses?: readonly string[],
    ) => readonly Statement<object>[];
    /** These are gone, with all of their parts: owners whose ID starts with theirs and a `/`. */
    readonly forget: (collection: string, ids: readonly string[]) => Statement<object>;
    /**
     * For a batch that takes values away from many owners: they let go of every file that isn't
     * named any more in the text that they have now. `owners` selects each `owner` with that text as
     * `names`.
     */
    readonly forgetUnnamed: (collection: string, owners: Statement<object>) => Statement<object>;
    /**
     * The same as `forget` for the owners whose `id` is in `ids` in this batch, and their files are gone with it,
     * unless something else uses them. The bucket follows a moment later.
     */
    readonly erase: (
      collection: string,
      ids: Statement<object>,
    ) => Effect.Effect<readonly Statement<object>[], never, Call>;
    /**
     * Puts files into the library, where they stay until staff delete them. What a picture shows, by
     * language, is kept where nobody has described it there yet.
     */
    readonly keep: (
      files: readonly {
        readonly id: string;
        readonly alt: { readonly [language: string]: string };
      }[],
    ) => Statement<object>;
    /** What uses these files now. */
    readonly usersOf: (
      ids: readonly string[],
    ) => Effect.Effect<readonly { readonly file: string; readonly owner: FileOwner }[], SqlError>;
    /** A recording's name and current owners. Its public address alone gives no access to a transcript. */
    readonly recording: (
      id: string,
    ) => Effect.Effect<
      { readonly name: string; readonly owners: readonly FileOwner[] } | undefined,
      SqlError,
      Call
    >;
    /** Only the current version of a library file is public. Other versions need a readable owner. */
    readonly hiddenFromStaff: (
      ids: readonly string[],
      options?: { readonly former: boolean },
    ) => Effect.Effect<ReadonlySet<string>, SqlError, Call>;
    /**
     * Looks files up to show them. A private one gets an address that works for a while, only in the
     * browser of the visitor or the member of staff who asked. With `byRight` it gets one that stays,
     * because whoever asks may read what has the file: each time that somebody opens it, the hook
     * `opens` says whether they still may. In a job nobody asks, so it gets that one too. Unknown
     * files and files hidden from staff are left out.
     */
    readonly describe: (
      ids: readonly string[],
      options: { readonly private: boolean; readonly byRight?: boolean },
    ) => Effect.Effect<ReadonlyMap<string, DescribedFile>, SqlError, Call>;
    /** The IDs of the files whose public address these links are, now or before a replacement. */
    readonly idsAt: (links: readonly string[]) => Effect.Effect<ReadonlyMap<string, string>>;
  }
>()("@repo/files/Files") {}
