import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const settings = { staff: { can: "settings.edit" } } as const;
/** Only an owner has this one. Whoever says where a service is gets everybody's data. */
const owners = { staff: { can: "staff.edit" } } as const;
const Address = Schema.NullOr(Schema.String);

const Message = Schema.Struct({
  id: Schema.String,
  /** `null` for what the site's code has written itself. */
  event: Schema.NullOr(Schema.String),
  state: Schema.Literals(["waiting", "taken", "failed", "dropped"]),
  tries: Schema.Int,
  madeAt: Schema.Int,
  triedAt: Schema.NullOr(Schema.Int),
  /** The status of the last answer. `null` if there was none. */
  status: Schema.NullOr(Schema.Int),
  /**
   * How the last answer began, while the message waits. A service can repeat there what was in the
   * message, so only an owner gets it.
   */
  answer: Schema.NullOr(Schema.String),
  /** Why there was no answer. */
  problem: Schema.NullOr(Schema.String),
});

/** The services that the site tells what happens, for staff. */
export const receivers = contract("receivers", {
  operations: {
    list: operation({
      says: "The services that the site tells what happens, and how that goes.",
      input: {},
      output: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          /** Only for an owner, because it often has a key in it. */
          address: Address,
          hasAddress: Schema.Boolean,
          /** The service said that it wants no more. */
          isOff: Schema.Boolean,
          events: Schema.Array(Schema.String),
          waiting: Schema.Int,
          /** Those that are lost until somebody sends them again or says that it's fine. */
          failed: Schema.Int,
          /** Of those, the ones of which Pakshi still knows what was in them. */
          canSendAgain: Schema.Int,
          lastFailedAt: Schema.NullOr(Schema.Int),
          lastTakenAt: Schema.NullOr(Schema.Int),
        }),
      ),
      who: settings,
      reads: true,
    }),
    set_address: operation({
      says: "Says where a service is. What waits goes there from now on. Without an address it gets nothing.",
      input: { name: Schema.String, address: Address },
      output: Schema.Void,
      who: owners,
      thing: "receiver",
    }),
    try: operation({
      says: "Sends a message to a service that says it is only a test.",
      input: { name: Schema.String },
      output: Schema.Void,
      who: settings,
      thing: "receiver",
    }),
    messages: operation({
      says: "What a service got or didn't get, the latest first.",
      input: { name: Schema.String, cursor: Schema.NullOr(Schema.String) },
      output: Schema.Struct({
        items: Schema.Array(Message),
        /** For the next ones, as `cursor`. */
        next: Schema.NullOr(Schema.String),
      }),
      who: settings,
      reads: true,
    }),
    send_again: operation({
      says: "Tries all messages again that a service didn't take.",
      input: { name: Schema.String },
      output: Schema.Void,
      who: settings,
      thing: "receiver",
    }),
    dismiss: operation({
      says: "Says that it's fine that a service didn't take them. Nobody sends them again.",
      /** `until` is the `lastFailedAt` that somebody saw, so a later one stays. */
      input: { name: Schema.String, until: Schema.Int },
      output: Schema.Void,
      who: settings,
      thing: "receiver",
    }),
  },
});
