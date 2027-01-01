import { readLocal, resolveLocal, parseInstant } from "@repo/definition/time";
import { rewindSite } from "@repo/deploy";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { rewindOnCloud } from "../cloud/rewind.ts";
import { confirmWith } from "../confirm.ts";
import type { Answer } from "../output.ts";
import { outsideServices } from "../recovery.ts";
import { withSiteOrProject } from "../with-site.ts";

export class TimeRefused extends Schema.TaggedError<TimeRefused, { readonly brand: unique symbol }>(
  "@pakshi/cli/TimeRefused",
)("TimeRefused", { time: Schema.String }) {
  override get message() {
    return `"${this.time}" must identify one time in the past. Include Z or an offset, as in 2026-03-04T09:00Z or 2026-03-04T09:00+05:30.`;
  }
}

/** Pakshi Cloud writes the state from before each rewind down, and finds it by its time. */
class NoBookmarkNeeded extends Schema.TaggedError<
  NoBookmarkNeeded,
  { readonly brand: unique symbol }
>("@pakshi/cli/NoBookmarkNeeded")("NoBookmarkNeeded", {}) {
  override readonly message =
    "Nothing was changed. A bookmark is only for a site in its owner's Cloudflare account. For a project on Pakshi Cloud, give the time alone.";
}

interface Input {
  readonly time: string;
  /** From the command that an earlier rewind printed. */
  readonly bookmark: string | null;
  readonly confirm: string | null;
}

/** The time that somebody wrote, once they agreed to lose what came after it. */
const readTime = Effect.fnUntraced(function* ({
  name,
  time,
  bookmark,
  confirm,
}: Input & { readonly name: string }) {
  const local = readLocal(time);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const instant = local ? resolveLocal(local, timeZone) : parseInstant(time);
  if (
    instant === undefined ||
    instant >= (yield* Clock.currentTimeMillis) ||
    (local && instant !== resolveLocal(local, timeZone, "later"))
  )
    return yield* new TimeRefused({ time });
  const at = new Date(instant);
  const what = `discard all changes to ${name} after the restored point, including bookings and payment records`;
  const cutoff =
    bookmark === null
      ? `The requested UTC cutoff is ${at.toISOString()}. Cloudflare may restore records from a few minutes earlier.`
      : `The bookmark sets the UTC cutoff at ${at.toISOString()}.`;
  const details = `${cutoff}\n${outsideServices}`;
  yield* confirmWith(confirm, {
    site: name,
    command: `npx pakshi rewind ${local ? at.toISOString() : time}${bookmark === null ? "" : ` --bookmark ${bookmark}`}`,
    what,
    details,
  });
  if (confirm !== null) yield* Console.error(`${details}\nThis will ${what}.`);
  return at;
});

interface Found {
  readonly at: Date;
  /** Whether the state itself was named, and not only its time. */
  readonly isExact: boolean;
}

const answerFor = (name: string, { at, isExact }: Found, undo: string): Answer => {
  const when = at.toISOString();
  const mayBeEarlier =
    ", or up to a few minutes before that: Cloudflare notes the time of a state only every few minutes";
  return {
    text: `The records of ${name} are as they were at ${when}${isExact ? "" : mayBeEarlier}. Everybody has to sign in again. Files that were deleted since then don't come back. If the site's key was renewed since then, the old one stays worthless, and staff connect their authenticator apps again.\nTo return to the records from before this command, run:\n${undo}`,
    data: { at: when, undo },
  };
};

export const rewind = (input: Input) =>
  withSiteOrProject(
    Effect.fnUntraced(function* ({ name }) {
      const at = yield* readTime({ name, ...input });
      const { bookmark } = input;
      const undo = yield* rewindSite(name, { at, bookmark });
      return answerFor(name, { at, isExact: bookmark !== null }, undo);
    }),
    Effect.fnUntraced(function* (project) {
      const { name } = project;
      if (input.bookmark !== null) return yield* new NoBookmarkNeeded();
      const at = yield* readTime({ name, ...input });
      const before = yield* rewindOnCloud(project, at);
      return answerFor(name, { at, isExact: false }, `npx pakshi rewind ${before.toISOString()}`);
    }),
  );
