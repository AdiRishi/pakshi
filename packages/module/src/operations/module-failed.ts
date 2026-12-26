import * as Schema from "effect/Schema";

/** What some work belongs to, for the words of a failure. */
export interface Part {
  /** The module that does it. */
  readonly module: string;
  /** The operation or the hook, such as "files.use". */
  readonly doing: string;
}

/** A mistake in one module, for whoever reads the log of another one that asked for its help. */
export class ModuleFailed extends Schema.TaggedError<
  ModuleFailed,
  { readonly brand: unique symbol }
>("@repo/module/ModuleFailed")("ModuleFailed", {
  module: Schema.String,
  doing: Schema.String,
  /** It tried to wait where nothing can. */
  hasWaited: Schema.Boolean,
  cause: Schema.Defect(),
}) {
  override get message() {
    return this.hasWaited
      ? `${this.module} had to wait in ${this.doing}, which runs in a transaction. Wait before the transaction starts. An operation can also say waits: true.`
      : `${this.module} failed in ${this.doing}.`;
  }
}
