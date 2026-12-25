import { rewindSite } from "@repo/deploy";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { confirmWith } from "../confirm.ts";
import { withSite } from "../with-site.ts";

export class TimeRefused extends Schema.TaggedError<TimeRefused, { readonly brand: unique symbol }>(
  "@pakshi/cli/TimeRefused",
)("TimeRefused", { time: Schema.String }) {
  override get message() {
    return `"${this.time}" isn't a time in the past. Write it as 2027-03-04T09:00, or with a time zone as 2027-03-04T09:00Z.`;
  }
}

export const rewind = ({
  time,
  confirm,
}: {
  readonly time: string;
  readonly confirm: string | null;
}) =>
  withSite(
    Effect.fnUntraced(function* ({ name, account }) {
      const at = new Date(time);
      // An invalid date is not before anything.
      if (!(at.getTime() < (yield* Clock.currentTimeMillis)))
        return yield* new TimeRefused({ time });
      const when = at.toISOString();
      yield* confirmWith(confirm, {
        site: name,
        command: `pakshi rewind ${time}`,
        what: `take away everything that visitors and staff of ${name} saved after ${when}, also bookings and payments`,
      });
      const { database, wayBack } = yield* rewindSite(name, at);
      const undo = `CLOUDFLARE_ACCOUNT_ID=${account} npx cf d1 time-travel restore ${database} --bookmark ${wayBack} --force`;
      return {
        text: `The records of ${name} are as they were at ${when}. Everybody has to sign in again. Files that were deleted since then don't come back.\nTo return to the records from before this command, run:\n${undo}`,
        data: { at: when, undo },
      };
    }),
  );
