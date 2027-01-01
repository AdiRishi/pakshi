import { SaidSchema } from "@repo/definition/schema";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** What the site tells about its own work. */
export const workflows = contract("workflows", {
  operations: {
    attempted: operation({
      says: "A standalone site attempted to start or restart a workflow.",
      input: { restart: Schema.Boolean },
      output: Schema.Void,
      log: "never",
    }),
    /**
     * Staff can start it again, unless it was refused what the person who pressed its button may not
     * do. It would be refused again.
     */
    failed: operation({
      says: "A run on Cloudflare Workflows ended because of an error.",
      input: {
        /** As the definition lists it. */
        workflow: Schema.String,
        id: Schema.String,
        /** The step to go on with. The site gets it back as it is. */
        from: Schema.NullOr(Schema.Struct({ name: Schema.String, count: Schema.Int })),
        error: Schema.String,
        /** If a refusal ended it: its code, and what staff read. */
        refusal: Schema.NullOr(Schema.Struct({ code: Schema.String, says: SaidSchema })),
      },
      output: Schema.Void,
      log: "never",
    }),
  },
});

/** What other services send to the site, whose own code has checked who sent it. */
export const webhooks = contract("webhooks", {
  operations: {
    /**
     * Answers once the message is saved. The same one is saved a single time. If something is `wrong`
     * with it, staff see that, and the sender hears it and can send it again.
     */
    received: operation({
      says: "Another service sent a message to one of the site's webhooks.",
      input: {
        webhook: Schema.String,
        /** The sender's own name for the message. */
        id: Schema.NonEmptyString,
        body: Schema.Json,
        headers: Schema.Record(Schema.String, Schema.String),
        wrong: Schema.NullOr(Schema.String),
      },
      output: Schema.Void,
      log: "never",
    }),
    /** Answers once the message is saved. */
    send: operation({
      says: "Sends something to a service that the site names in its definition.",
      input: {
        webhook: Schema.String,
        body: Schema.Json,
        /** Of all with the same, only the first is sent, ever. */
        once: Schema.NullOr(Schema.NonEmptyString),
      },
      output: Schema.Void,
      log: "never",
    }),
  },
});
