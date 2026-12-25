import { rewindSite } from "@repo/deploy";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { rewindOnCloud } from "../cloud/rewind.ts";
import { confirmWith } from "../confirm.ts";
import type { Answer } from "../output.ts";
import { withSiteOrProject } from "../with-site.ts";

export class TimeRefused extends Schema.TaggedError<TimeRefused, { readonly brand: unique symbol }>(
  "@pakshi/cli/TimeRefused",
)("TimeRefused", { time: Schema.String }) {
  override get message() {
    return `"${this.time}" isn't a time in the past. Write it as 2027-03-04T09:00, or with a time zone as 2027-03-04T09:00Z.`;
  }
}

interface Input {
  readonly time: string;
  readonly confirm: string | null;
}

/** The time that somebody wrote, once they agreed to lose what came after it. */
const readTime = Effect.fnUntraced(function* ({
  name,
  time,
  confirm,
}: Input & { readonly name: string }) {
  const at = new Date(time);
  // An invalid date is not before anything.
  if (!(at.getTime() < (yield* Clock.currentTimeMillis))) return yield* new TimeRefused({ time });
  yield* confirmWith(confirm, {
    site: name,
    command: `pakshi rewind ${time}`,
    what: `take away everything that visitors and staff of ${name} saved after ${at.toISOString()}, also bookings and payments`,
  });
  return at;
});

const answerFor = ({
  name,
  at,
  undo,
}: {
  readonly name: string;
  readonly at: Date;
  readonly undo: string;
}): Answer => {
  const when = at.toISOString();
  return {
    text: `The records of ${name} are as they were at ${when}. Everybody has to sign in again. Files that were deleted since then don't come back.\nTo return to the records from before this command, run:\n${undo}`,
    data: { at: when, undo },
  };
};

export const rewind = ({ time, confirm }: Input) =>
  withSiteOrProject(
    Effect.fnUntraced(function* ({ name, account }) {
      const at = yield* readTime({ name, time, confirm });
      const { database, wayBack } = yield* rewindSite(name, at);
      return answerFor({
        name,
        at,
        undo: `CLOUDFLARE_ACCOUNT_ID=${account} npx cf d1 time-travel restore ${database} --bookmark ${wayBack} --force`,
      });
    }),
    Effect.fnUntraced(function* (project) {
      const { name } = project;
      const at = yield* readTime({ name, time, confirm });
      const before = yield* rewindOnCloud(project, at);
      return answerFor({ name, at, undo: `npx pakshi rewind ${before.toISOString()}` });
    }),
  );
