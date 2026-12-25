import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";

import { AsJson } from "./output.ts";

export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>("@pakshi/cli/NotConfirmed")("NotConfirmed", { command: Schema.String, what: Schema.String }) {
  override get message() {
    return `Nothing was changed. This would ${this.what}. To do it, run \`${this.command}\`.`;
  }
}

/** Goes on only if somebody typed the site's name, here or with the flag. */
export const confirmWith = Effect.fnUntraced(function* (
  given: string | null,
  {
    site,
    command,
    what,
  }: { readonly site: string; readonly command: string; readonly what: string },
) {
  const stdio = yield* Stdio.Stdio;
  const canAsk = !(yield* AsJson) && (yield* stdio.stdinIsTerminal);
  const answer =
    given === null && canAsk
      ? yield* Prompt.run(Prompt.String({ message: `This will ${what}. Type ${site} to go on` }))
      : given;
  if (answer !== site)
    return yield* new NotConfirmed({ command: `${command} --confirm ${site}`, what });
});
