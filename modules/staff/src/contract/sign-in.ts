import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { RoleName } from "./role.ts";

const SignedIn = Schema.Struct({
  /** Then `finish` follows, with a code. */
  needsCode: Schema.Boolean,
});
/** From the part of a link's address after `#`. */
const token = Schema.String;
const who = { public: true } as const;

// Better Auth keeps the accounts of staff, and it works with promises. So nothing here that changes
// something can run in one transaction, and each of those says `waits: true`.
/** What a browser can ask before somebody has signed in, at `POST /staff/sign-in`. */
export const signIn = contract("sign_in", {
  operations: {
    read_site: operation({
      says: "The name of the site, so that people see whose Studio they sign in to.",
      input: {},
      output: Schema.Struct({ name: Schema.String }),
      who,
      reads: true,
    }),
    start: operation({
      says: "Signs in with an email address and a password.",
      input: { email: Schema.String, password: Schema.String },
      output: SignedIn,
      who,
      waits: true,
    }),
    finish: operation({
      says: "Finishes signing in, for whoever has connected an authenticator app.",
      input: {
        /** Six digits from the app, or one of the recovery codes. */
        code: Schema.String,
      },
      output: Schema.Void,
      who,
      waits: true,
    }),
    forgot_password: operation({
      says: "Sends a link for a new password. The answer never says whether the address has an account.",
      input: { email: Schema.String },
      output: Schema.Void,
      who,
      waits: true,
    }),
    read_succession: operation({
      says: "Shows the intended successor without accepting.",
      input: { token },
      output: Schema.Struct({ email: Schema.String, existing: Schema.Boolean }),
      who,
      reads: true,
    }),
    prepare_successor: operation({
      says: "Prepares credentials for a new successor without opening a session.",
      input: { token, name: Schema.String, password: Schema.String },
      output: Schema.Struct({
        enrollment: Schema.String,
        address: Schema.String,
        recoveryCodes: Schema.Array(Schema.String),
      }),
      who,
      waits: true,
    }),
    confirm_successor: operation({
      says: "Accepts with a code from the new authenticator.",
      input: { token, enrollment: Schema.String, code: Schema.String },
      output: Schema.Void,
      who,
      waits: true,
    }),
    accept_succession: operation({
      says: "Accepts as the invited member after signing in.",
      input: { token },
      output: Schema.Void,
      who,
      waits: true,
    }),
    read_invitation: operation({
      says: "What the page behind an invitation shows.",
      input: { token },
      output: Schema.Struct({
        email: Schema.String,
        role: RoleName,
        /** Only the first owner's invitation starts setup. */
        setup: Schema.NullOr(Schema.Struct({ sendsEmails: Schema.Boolean })),
      }),
      who,
      reads: true,
    }),
    accept_invitation: operation({
      says: "Makes the account of somebody who was invited, and signs them in.",
      input: {
        token,
        name: Schema.String,
        password: Schema.String,
        /** Whether they want the emails that the site sends to its staff. */
        getsEmails: Schema.Boolean,
      },
      output: Schema.Void,
      who,
      waits: true,
    }),
    read_password_link: operation({
      says: "Whose new password a link is for.",
      input: { token },
      output: Schema.Struct({ email: Schema.String }),
      who,
      reads: true,
    }),
    set_password: operation({
      says: "Chooses a new password with a link, and signs in.",
      input: { token, password: Schema.String },
      output: SignedIn,
      who,
      waits: true,
    }),
  },
});
