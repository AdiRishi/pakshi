import { PermissionSchema } from "@repo/definition/schema";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { RoleName } from "./role.ts";

const Language = Schema.Literals(["en", "fr"]);
const who = { staff: { can: "any staff" } } as const;

// Better Auth keeps the sessions, passwords and authenticator apps of staff, and it works with
// promises. So whatever asks it says `waits: true`.
/** What staff ask about themselves. */
export const own = contract("staff", {
  operations: {
    me: operation({
      says: "Who is signed in, and what they may do.",
      input: {},
      output: Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        email: Schema.String,
        role: RoleName,
        /** All that they have, also what comes with another permission. */
        permissions: Schema.Array(PermissionSchema),
        /** Changes when assignments, roles or the scope of a saved record change. */
        accessRevision: Schema.optionalKey(Schema.String),
        canReadUsage: Schema.optionalKey(Schema.Literal(true)),
        getsEmails: Schema.Boolean,
        /** The one that they want Studio in. `null` until they have chosen. */
        language: Schema.NullOr(Language),
        /** They have connected an authenticator app. */
        hasAuthenticator: Schema.Boolean,
        /** They develop the site on their own computer, where nothing asks for a code. */
        isDeveloper: Schema.Boolean,
        /**
         * They see Studio as somebody with `role` does, because the browser sent it in the header
         * `Pakshi-Role`. Everything that would change something is refused.
         */
        isLooking: Schema.Boolean,
        /**
         * The team has to use such an app, and they haven't connected one. Until then, everything but
         * their own account is refused with `second_step` and "app" in `fields`.
         */
        mustConnect: Schema.Boolean,
        /** Some of what they may do asks for a code from such an app. */
        needsAuthenticator: Schema.Boolean,
      }),
      who,
      reads: true,
    }),
    object_to_succession: operation({
      says: "Stops a claim until the host investigates.",
      input: { id: Schema.String },
      output: Schema.Void,
      who,
      log: "never",
    }),
    recovery_options: operation({
      says: "Whether the signed-in person has an authenticator app and any unused recovery codes.",
      input: {},
      output: Schema.Literals(["no_app", "available", "exhausted"]),
      who,
      reads: true,
      waits: true,
    }),
    sign_out: operation({
      says: "Signs this browser out.",
      input: {},
      output: Schema.Void,
      who,
      log: "never",
      waits: true,
    }),
    save_settings: operation({
      says: "Changes one's own name, and whether one gets emails from the site.",
      input: { name: Schema.String, getsEmails: Schema.Boolean },
      output: Schema.Void,
      who,
      thing: "member",
    }),
    choose_language: operation({
      says: "Chooses the language of Studio, on every device of this person.",
      input: { language: Language },
      output: Schema.Void,
      who,
      log: "never",
    }),
    change_password: operation({
      says: "Changes one's own password. Every other browser of this person is signed out.",
      input: { current: Schema.String, next: Schema.String },
      output: Schema.Void,
      who,
      thing: "member",
      waits: true,
    }),
    connect_authenticator: operation({
      says: "Begins to connect an authenticator app. `confirm_authenticator` finishes it.",
      input: { password: Schema.String },
      output: Schema.Struct({
        /** An `otpauth://` address, to show as a QR code. */
        address: Schema.String,
        recoveryCodes: Schema.Array(Schema.String),
      }),
      who,
      log: "never",
      waits: true,
    }),
    confirm_authenticator: operation({
      says: "Connects the authenticator app, with the first code that it shows.",
      input: { code: Schema.String },
      output: Schema.Void,
      who,
      thing: "member",
      waits: true,
    }),
    disconnect_authenticator: operation({
      says: "Disconnects the authenticator app.",
      input: { password: Schema.String },
      output: Schema.Void,
      who: { staff: { can: "any staff" } },
      thing: "member",
      waits: true,
    }),
    renew_recovery_codes: operation({
      says: "Makes new recovery codes. The old ones stop working.",
      input: { password: Schema.String },
      output: Schema.Struct({ recoveryCodes: Schema.Array(Schema.String) }),
      who: { staff: { can: "any staff" } },
      thing: "member",
      waits: true,
    }),
  },
});
