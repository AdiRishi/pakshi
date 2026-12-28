import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";

import { AsJson } from "./output.ts";

export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>("@pakshi/cli/NotConfirmed")("NotConfirmed", {
  command: Schema.String,
  what: Schema.String,
  details: Schema.optionalKey(Schema.String),
}) {
  override get message() {
    const { what, details, command } = this;
    return [
      `Nothing was changed. This would ${what}.`,
      details === undefined ? " " : `\n\n${details}\n\n`,
      `To do it, run \`${command}\`.`,
    ].join("");
  }
}

/** Goes on only if somebody typed the site's name, here or with the flag. */
export const confirmWith = Effect.fnUntraced(function* (
  given: string | null,
  {
    site,
    command,
    what,
    details,
  }: {
    readonly site: string;
    readonly command: string;
    readonly what: string;
    /** What somebody has to read before they decide. */
    readonly details?: string;
  },
) {
  const stdio = yield* Stdio.Stdio;
  const canAsk = !(yield* AsJson) && (yield* stdio.stdinIsTerminal);
  const answer =
    given === null && canAsk
      ? yield* Prompt.run(
          Prompt.String({
            message: `${details === undefined ? "" : `${details}\n\n`}This will ${what}. Type ${site} to go on`,
          }),
        )
      : given;
  if (answer !== site)
    return yield* new NotConfirmed({
      command: `${command} --confirm ${site}`,
      what,
      ...(details !== undefined && { details }),
    });
});

/** Asks before a release goes online that doesn't use some saved values. */
export const confirmLeftBehind = (
  {
    confirm,
    prebuilt,
    reviewed,
  }: {
    readonly confirm: string | null;
    readonly prebuilt: boolean;
    readonly reviewed?: string | null;
  },
  site: string,
  details: string | null,
) =>
  details === null
    ? Effect.void
    : confirmWith(confirm, {
        site,
        command: reviewed
          ? `npx pakshi deploy --reviewed ${reviewed}`
          : `npx pakshi deploy${prebuilt ? " --prebuilt" : ""}`,
        what: "put the new release online",
        details,
      });
