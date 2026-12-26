import * as Schema from "effect/Schema";

/** Every error says in its message what happened and what to do. */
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

/** The database has records of an earlier time that don't fit the site, and today's have to come back. */
export class NotTakenBack extends Schema.TaggedError<
  NotTakenBack,
  { readonly brand: unique symbol }
>("@repo/deploy/NotTakenBack")("NotTakenBack", {
  /** Why the rewind failed. */
  reason: Schema.String,
}) {
  override get message() {
    return `The records are those of the earlier time, and don't fit the site. ${this.reason}`;
  }
}

/** A copy of these records would be no backup. */
export class NotWhole extends Schema.TaggedError<NotWhole, { readonly brand: unique symbol }>(
  "@repo/deploy/NotWhole",
)("NotWhole", { unfinished: Schema.Literals(["restore", "rewind"]) }) {
  override get message() {
    return `A ${this.unfinished} of this site hasn't finished, so its records aren't whole, and nothing was copied. Run the same \`npx pakshi ${this.unfinished}\` again, and it goes on. Then make the backup.`;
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
