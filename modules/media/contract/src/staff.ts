import type {
  MediaAsset,
  MediaDelete,
  MediaDeleted,
  MediaPage,
  MediaQuery,
  MediaUpdate,
  MediaUpdated,
} from "./types.ts";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };

/**
 * The staff operations of the Media module, for clients that do not install the Runtime.
 * `upload` and `file` are whole requests, so they are not listed here.
 */
export type ModuleOperations = {
  list: Declares<MediaQuery, MediaPage>;
  get: Declares<{ readonly id: string }, MediaAsset | null>;
  update: Declares<MediaUpdate, MediaUpdated>;
  /** Deletes the image and its files for good, unless something needs it. */
  delete: Declares<MediaDelete, MediaDeleted>;
};
