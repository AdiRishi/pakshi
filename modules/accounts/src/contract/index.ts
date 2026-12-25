import { call, calls } from "@repo/runtime/contract";
import * as Schema from "effect/Schema";

/** `id`, `email`, `name` and the site's own fields, in wire form. Private fields are left out. */
const Account = Schema.Record(Schema.String, Schema.Json);
export type Account = typeof Account.Type;

const Values = Schema.Record(Schema.String, Schema.Json);

/** What `site.accounts` asks the Runtime for. */
export const AccountsCalls = calls(
  /** The visitor's own, or `null` if nobody is signed in. */
  call("accounts.current", { input: {}, output: Schema.NullOr(Account), reads: true }),
  call("accounts.get", {
    input: {
      by: Schema.Union([
        Schema.Struct({ id: Schema.String }),
        Schema.Struct({ email: Schema.String }),
      ]),
    },
    output: Schema.NullOr(Account),
    reads: true,
  }),
  /** If there is an account with this email, it comes back unchanged. */
  call("accounts.add", {
    /** `email`, perhaps `name`, and the site's own fields. */
    input: { person: Values },
    output: Account,
  }),
  call("accounts.update", {
    /** A value, or `{ add: n }` for a number. */
    input: { id: Schema.String, changes: Values },
    output: Account,
  }),
);

/** What `site.rateLimit` asks. This module answers it, because it knows who is visiting. */
export const LimitCalls = calls(
  /** Refuses with `too_many`. */
  call("limits.take", {
    input: {
      /** Chosen by the site. Each name has a count of its own. */
      name: Schema.String,
      times: Schema.Int.check(Schema.isGreaterThan(0)),
      per: Schema.Literals(["minute", "hour", "day"]),
    },
    output: Schema.Void,
    // A page that counts its visitors must still open in a preview.
    reads: true,
  }),
);

/** What staff ask for in Studio. */
export const AccountsStaffCalls = calls(
  /** Deletes an account with everything that belongs to it. */
  call("accounts.delete", {
    input: { id: Schema.String },
    output: Schema.Void,
    staff: { area: "records" },
  }),
);
