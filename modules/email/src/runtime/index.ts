import { Call, type ExplainJob, type Module } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { EmailCalls } from "../contract/index.ts";
import { Email } from "../email.ts";
import { deliverJob, EmailJobs, emailJobs } from "./jobs.ts";
import { emailSending } from "./send.ts";
import { migrations } from "./tables.ts";

export { simulatedEmailMigrations } from "./tables.ts";

export { Delivery } from "./delivery/delivery.ts";
export { cloudflareDelivery } from "./delivery/cloudflare.ts";
export { siteDelivery } from "./delivery/site.ts";
export { simulatedDelivery, simulatedEmails } from "./delivery/simulated.ts";

const readEmail = Schema.decodeUnknownOption(deliverJob.payloadSchema);

const explainJob: ExplainJob = (_, payload) => {
  const email = Option.getOrUndefined(readEmail(payload));
  const subject = email?.subject ?? "";
  return {
    area: "records",
    title: {
      en: `${email?.to ?? "Somebody"} didn't get the email "${subject}"`,
      fr: `${email?.to ?? "Quelqu'un"} n'a pas reçu l'e-mail « ${subject} »`,
    },
  };
};

export const emailModule: Module = {
  id: "email",
  migrations,
  calls: EmailCalls,
  jobs: EmailJobs,
  explainJob,
  explainMany: {
    [deliverJob._tag]: (count) => ({
      en: `${count} emails weren't sent`,
      fr: `${count} e-mails n'ont pas été envoyés`,
    }),
  },
};

const siteCalls = EmailCalls.toLayer(
  Effect.gen(function* () {
    const { send } = yield* Email;
    return {
      "email.send": Effect.fnUntraced(function* ({ replyTo, unsubscribe, once, ...email }) {
        const { extension } = yield* Call;
        yield* send({
          ...email,
          replyTo: replyTo ?? undefined,
          unsubscribe: unsubscribe ?? undefined,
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
