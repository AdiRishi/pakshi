import { call, calls } from "@repo/runtime/contract";
import * as Schema from "effect/Schema";

import { Role } from "./roles.ts";

export { areasOf, Role, roles } from "./roles.ts";

const Language = Schema.Literals(["en", "fr"]);
const SignedIn = Schema.Struct({
  /** Then `sign_in.finish` follows, with a code. */
  needsCode: Schema.Boolean,
});
/** From the part of a link's address after `#`. */
const token = Schema.String;

/** What a browser can ask before somebody has signed in, at `POST /staff/sign-in`. */
export const SignInCalls = calls(
  /** So that people see whose Studio they sign in to. The website says it to everybody too. */
  call("sign_in.read_site", {
    input: {},
    output: Schema.Struct({ name: Schema.String }),
  }),
  call("sign_in.start", {
    input: { email: Schema.String, password: Schema.String },
    output: SignedIn,
  }),
  call("sign_in.finish", {
    input: {
      /** Six digits from the authenticator app, or one of the recovery codes. */
      code: Schema.String,
    },
    output: Schema.Null,
  }),
  /** The answer never says whether this address belongs to anybody. */
  call("sign_in.forgot_password", { input: { email: Schema.String }, output: Schema.Null }),
  /** What the page behind an invitation shows. Asking changes nothing. */
  call("sign_in.read_invitation", {
    input: { token },
    output: Schema.Struct({ email: Schema.String, role: Role }),
  }),
  call("sign_in.accept_invitation", {
    input: {
      token,
      name: Schema.String,
      password: Schema.String,
      /** Whether they want the emails that the site sends to its staff. */
      getsEmails: Schema.Boolean,
    },
    output: Schema.Null,
  }),
  call("sign_in.read_password_link", {
    input: { token },
    output: Schema.Struct({ email: Schema.String }),
  }),
  call("sign_in.set_password", { input: { token, password: Schema.String }, output: SignedIn }),
);

const Link = Schema.Struct({
  /** For the owner to copy. It is shown once, because Pakshi only keeps a hash of it. */
  url: Schema.String,
  /** Milliseconds since 1970. */
  expiresAt: Schema.Int,
});

/** What staff can ask about themselves and their colleagues. */
export const StaffCalls = calls(
  call("staff.me", {
    input: {},
    output: Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      email: Schema.String,
      role: Role,
      /** What Studio's menu can offer them. */
      areas: Schema.Array(Schema.Literals(["content", "records", "money", "team", "settings"])),
      getsEmails: Schema.Boolean,
      /** The one that they want Studio in. `null` until they have chosen. */
      language: Schema.NullOr(Language),
      /** They have connected an authenticator app. */
      hasAuthenticator: Schema.Boolean,
      /** They signed in with a code, so they can give money back if their role can. */
      passedSecondStep: Schema.Boolean,
    }),
    staff: { area: "own" },
  }),
  call("staff.sign_out", { input: {}, output: Schema.Null, staff: { area: "own" } }),
  call("staff.save_settings", {
    input: { name: Schema.String, getsEmails: Schema.Boolean },
    output: Schema.Null,
    staff: { area: "own" },
  }),
  /** For Studio on every device of theirs. */
  call("staff.choose_language", {
    input: { language: Language },
    output: Schema.Null,
    staff: { area: "own" },
  }),
  /** Everybody else who is signed in as this person has to sign in again. */
  call("staff.change_password", {
    input: { current: Schema.String, next: Schema.String },
    output: Schema.Null,
    staff: { area: "own" },
  }),
  /** Nothing changes until `staff.confirm_authenticator` gets the first code. */
  call("staff.connect_authenticator", {
    input: { password: Schema.String },
    output: Schema.Struct({
      /** An `otpauth://` address, to show as a QR code. */
      address: Schema.String,
      recoveryCodes: Schema.Array(Schema.String),
    }),
    staff: { area: "own" },
  }),
  call("staff.confirm_authenticator", {
    input: { code: Schema.String },
    output: Schema.Null,
    staff: { area: "own" },
  }),
  call("staff.disconnect_authenticator", {
    input: { password: Schema.String },
    output: Schema.Null,
    staff: { area: "own", secondStep: true },
  }),
  /** The old ones stop working. */
  call("staff.renew_recovery_codes", {
    input: { password: Schema.String },
    output: Schema.Struct({ recoveryCodes: Schema.Array(Schema.String) }),
    staff: { area: "own", secondStep: true },
  }),

  call("staff.list", {
    input: {},
    output: Schema.Struct({
      members: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
          email: Schema.String,
          role: Role,
          hasAuthenticator: Schema.Boolean,
          /** Each person decides that for themselves. */
          getsEmails: Schema.Boolean,
        }),
      ),
      invitations: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          email: Schema.String,
          role: Role,
          expiresAt: Schema.Int,
        }),
      ),
    }),
    staff: { area: "team" },
  }),
  /** Inviting an address again replaces its earlier invitation. */
  call("staff.invite", {
    input: { email: Schema.String, role: Role },
    output: Schema.Struct({ ...Link.fields, emailed: Schema.Boolean }),
    staff: { area: "team" },
  }),
  call("staff.cancel_invitation", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: { area: "team" },
  }),
  call("staff.change_role", {
    input: { id: Schema.String, role: Role },
    output: Schema.Null,
    staff: { area: "team" },
  }),
  /** Ends their sessions at once. */
  call("staff.remove", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: { area: "team" },
  }),
  /** For a colleague who forgot their password, on a site that doesn't send emails. */
  call("staff.make_password_link", {
    input: { id: Schema.String },
    output: Link,
    staff: { area: "team" },
  }),
);
