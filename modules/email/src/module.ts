import type { Files } from "@repo/files";
import type { InputOf } from "@repo/module/contract";
import {
  type Bucket,
  Call,
  type Database,
  defineModule,
  doing,
  type ExplainJob,
  type Jobs,
  type Limits,
  type Module,
  type ShownEmail as ShownKind,
  type Site,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readLogo, setLogo } from "./changing/logo.ts";
import { changing } from "./changing/operations.ts";
import { emailThing, logoThing } from "./changing/things.ts";
import { email } from "./contract/index.ts";
import type { Delivery } from "./delivery/delivery.ts";
import { deliver, deliverJob, ShownEmail } from "./delivery/jobs.ts";
import { standing } from "./delivery/standing.ts";
import { findWaiting } from "./delivery/waiting.ts";
import { Email } from "./email.ts";
import { migrations } from "./tables.ts";
import { forStaff } from "./texts/staff/index.ts";
import { withAddresses } from "./writing/addresses.ts";

const readEmail = Schema.decodeUnknownSync(ShownEmail);

/** An email about an email could fail for the same reason, and most of these are a wrong address. */
const explainJob: ExplainJob = (_, payload) => {
  const { to, subject } = readEmail(payload);
  if (subject !== undefined)
    return {
      isQuiet: true,
      needs: "people.edit",
      title: forStaff.said("job.one", { to, subject }),
    };
  return {
    isQuiet: true,
    needs: "people.edit",
    title: forStaff.said("job.secret", { to }),
    advice: forStaff.said("job.secretAdvice"),
  };
};

/** `site.system.email.send`. The site writes paragraphs, and Pakshi doesn't know in which language. */
const send = Effect.fnUntraced(function* ({
  text,
  replyTo,
  unsubscribe,
  once,
  secret,
  ...asked
}: InputOf<typeof email, "send">) {
  const { extension } = yield* Call;
  yield* (yield* Email).send({
    ...asked,
    parts: [{ text: withAddresses(text.replaceAll("\r\n", "\n").trim()) }],
    language: null,
    replyTo: replyTo ?? undefined,
    unsubscribe: unsubscribe ?? undefined,
    secret: secret && { until: null },
    // Two extensions can choose the same name, and so can a module of Pakshi.
    once: once === null ? undefined : `site:${extension ?? ""}:${once}`,
  });
});

type Needed = Bucket | Database | Delivery | Email | Files | Jobs | Limits | Site;

/** `emails` are those of all modules, for the page on which staff change their words. */
export const emailModule = <Services>(
  emails: () => readonly ShownKind<Services>[],
): Module<Needed | Services> =>
  defineModule(email, {
    migrations,
    handlers: {
      send,
      standing: () => standing,
      ...changing(emails),
      logo: () => readLogo,
      set_logo: setLogo,
    },
    jobs: [doing(deliverJob, deliver)],
    things: { email: emailThing(emails), email_logo: logoThing },
    attention: findWaiting,
    explainJob,
    explainMany: {
      [deliverJob._tag]: (count) => forStaff.said("job.many", { count }),
    },
  });
