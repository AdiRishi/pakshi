import { Call, type Module } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { EmailCalls } from "../contract/index.ts";
import { Email } from "../email.ts";
import { EmailJobs, emailJobs } from "./jobs.ts";
import { emailSending } from "./send.ts";
import { migrations } from "./tables.ts";

export { simulatedEmailMigrations } from "./tables.ts";

export { Delivery } from "./delivery/delivery.ts";
export { cloudflareDelivery } from "./delivery/cloudflare.ts";
export { siteDelivery } from "./delivery/site.ts";
export { simulatedDelivery, simulatedEmails } from "./delivery/simulated.ts";

export const emailModule: Module = { id: "email", migrations, calls: EmailCalls, jobs: EmailJobs };

const siteCalls = EmailCalls.toLayer(
  Effect.gen(function* () {
    const { send } = yield* Email;
    return {
      "email.send": Effect.fnUntraced(function* ({ replyTo, once, ...email }) {
        const { extension } = yield* Call;
        yield* send({
          ...email,
          replyTo: replyTo ?? undefined,
          // Two extensions can choose the same name, and so can a module of Pakshi.
          once: once === null ? undefined : `site:${extension ?? ""}:${once}`,
        });
        return null;
      }),
    };
  }),
);

/** Needs one of the three deliveries. */
export const emailLayer = Layer.mergeAll(siteCalls, emailJobs).pipe(
  Layer.provideMerge(emailSending),
);
