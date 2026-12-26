import { permissionsIn } from "@repo/definition";
import type { Files } from "@repo/files";
import type { InputOf } from "@repo/module/contract";
import {
  type Bucket,
  Call,
  type Database,
  defineModule,
  doing,
  type ExplainJob,
  type Limits,
  type Module,
  Refusal,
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
import { Email } from "./email.ts";
import { countVisitorEmail } from "./sending/limits.ts";
import { siteParts } from "./sending/parts.ts";
import type { StaffAddresses } from "./staff-addresses.ts";
import { migrations } from "./tables.ts";
import { forStaff } from "./texts/staff/index.ts";

const readEmail = Schema.decodeUnknownSync(ShownEmail);

/** An email about an email could fail for the same reason, and most of these are a wrong address. */
const explainJob: ExplainJob = (_, payload) => {
  const { to, subject, staffPermission } = readEmail(payload);
  if (subject !== undefined)
    return {
      isQuiet: true,
      needs: "people.edit",
      title: staffPermission
        ? forStaff.said("job.staff", { to })
        : forStaff.said("job.one", { to, subject }),
    };
  return {
    isQuiet: true,
    needs: "people.edit",
    title: forStaff.said("job.secret", { to }),
    advice: forStaff.said("job.secretAdvice"),
  };
};

/** `site.system.email.send`. The site writes in a language of its own. */
const send = Effect.fnUntraced(function* ({
  parts,
  replyTo,
  unsubscribe,
  once,
  secret,
  ...asked
}: InputOf<typeof email, "send">) {
  const { extension, release } = yield* Call;
  yield* countVisitorEmail;
  const { to } = asked;
  if (
    typeof to !== "string" &&
    to.staff !== "staff.edit" &&
    !permissionsIn(release.definition).has(to.staff)
  )
    return yield* new Refusal({
      code: "invalid",
      fields: ["to"],
      message: `"${to.staff}" isn't a permission of this site.`,
    });
  yield* (yield* Email).send({
    ...asked,
    parts: yield* siteParts(parts),
    language: null,
    replyTo: replyTo ?? undefined,
    unsubscribe: unsubscribe ?? undefined,
    secret: secret && { until: null },
    // Two extensions can choose the same name, and so can a module of Pakshi.
    once: once === null ? undefined : `site:${extension ?? ""}:${once}`,
  });
});

type Needed = Bucket | Database | Delivery | Email | Files | Limits | Site | StaffAddresses;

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
    explainJob,
    explainMany: {
      [deliverJob._tag]: (count) => forStaff.said("job.many", { count }),
    },
  });
