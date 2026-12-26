import { developWithWrangler } from "@repo/local";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Answer } from "../output.ts";
import { terminal } from "../terminal.ts";

export class NotStarted extends Schema.TaggedError<NotStarted, { readonly brand: unique symbol }>(
  "@pakshi/cli/NotStarted",
)("NotStarted", { reason: Schema.String }) {
  override get message() {
    return this.reason;
  }
}

/** Runs until somebody stops it. Wrangler keeps the terminal, with the keys that it knows. */
export const dev = Effect.fnUntraced(function* ({ args }: { readonly args: readonly string[] }) {
  const code = yield* Effect.tryPromise({
    try: () => developWithWrangler(process.cwd(), args, terminal),
    catch: (error) =>
      new NotStarted({ reason: error instanceof Error ? error.message : String(error) }),
  });
  yield* Effect.sync(() => {
    process.exitCode = code;
  });
  return {
    text: "Pakshi has stopped, and its data stays in .pakshi.",
    data: { code },
  } satisfies Answer;
});
