import { Call, type ExplainJob, type Module } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { EmailCalls } from "./contract/index.ts";
import { deliverJob, EmailJobs, emailJobs, ShownEmail } from "./delivery/jobs.ts";
import { Email } from "./email.ts";
import { emailServiceLayer } from "./sending/send.ts";
import { migrations } from "./tables.ts";

const readEmail = Schema.decodeUnknownSync(ShownEmail);

const explainJob: ExplainJob = (_, payload) => {
  const { to, subject } = readEmail(payload);
  if (subject !== undefined)
    return {
      needs: "people.edit",
      title: {
        en: `${to} didn't get the email "${subject}"`,
        fr: `${to} n'a pas reçu l'e-mail « ${subject} »`,
      },
    };
  return {
    needs: "people.edit",
    title: {
      en: `${to} didn't get an email with a code or a link that is only for them`,
      fr: `${to} n'a pas reçu d'e-mail contenant un code ou un lien personnel`,
    },
    advice: {
      en: "They can ask for a new one.",
      fr: "Cette personne peut en demander un autre.",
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
