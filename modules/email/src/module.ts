import { Call, type ExplainJob, type Module } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { EmailCalls } from "./contract/index.ts";
import { deliverJob, EmailJobs, emailJobs, ShownEmail } from "./delivery/jobs.ts";
import { Email } from "./email.ts";
import { emailServiceLayer } from "./sending/send.ts";
import { migrations } from "./tables.ts";
import { forStaff } from "./texts/staff/index.ts";

const readEmail = Schema.decodeUnknownSync(ShownEmail);

const explainJob: ExplainJob = (_, payload) => {
  const { to, subject } = readEmail(payload);
  if (subject !== undefined)
    return {
      needs: "people.edit",
      title: forStaff.said("job.one", { to, subject }),
    };
  return {
    needs: "people.edit",
    title: forStaff.said("job.secret", { to }),
    advice: forStaff.said("job.secretAdvice"),
  };
};

export const emailModule: Module = {
  id: "email",
  migrations,
  calls: EmailCalls,
  jobs: EmailJobs,
  explainJob,
  explainMany: {
    [deliverJob._tag]: (count) => forStaff.said("job.many", { count }),
  },
};

const siteCalls = EmailCalls.toLayer(
  Effect.gen(function* () {
    const { send } = yield* Email;
    return {
      "email.send": Effect.fnUntraced(function* ({ replyTo, unsubscribe, once, secret, ...email }) {
        const { extension } = yield* Call;
        yield* send({
          ...email,
          replyTo: replyTo ?? undefined,
          unsubscribe: unsubscribe ?? undefined,
          secret: secret && { until: null },
          // Two extensions can choose the same name, and so can a module of Pakshi.
          once: once === null ? undefined : `site:${extension ?? ""}:${once}`,
        });
      }),
    };
  }),
);

/** Needs one of the three deliveries. */
export const emailLayer = Layer.mergeAll(siteCalls, emailJobs).pipe(
  Layer.provideMerge(emailServiceLayer),
);
