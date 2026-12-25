import * as Schema from "effect/Schema";

/** What can go wrong with the site itself, which is somewhere that this code doesn't know. */
export interface KnownError {
  readonly _tag: string;
  readonly message: string;
}

export class BackupFailed extends Schema.TaggedError<
  BackupFailed,
  { readonly brand: unique symbol }
>("@repo/deploy/BackupFailed")("BackupFailed", { detail: Schema.String }) {
  override get message() {
    return `The backup isn't complete. ${this.detail} Run the command again with the same folder, and it goes on with the files that are missing.`;
  }
}

/** The folder is no backup, or one that this command must not touch. */
export class FolderRefused extends Schema.TaggedError<
  FolderRefused,
  { readonly brand: unique symbol }
>("@repo/deploy/FolderRefused")("FolderRefused", {
  folder: Schema.String,
  detail: Schema.String,
}) {
  override get message() {
    return `${this.folder} ${this.detail} Nothing was changed.`;
  }
}

export class RestoreRefused extends Schema.TaggedError<
  RestoreRefused,
  { readonly brand: unique symbol }
>("@repo/deploy/RestoreRefused")("RestoreRefused", { reason: Schema.String }) {
  override get message() {
    return `${this.reason} Nothing was changed.`;
  }
}
