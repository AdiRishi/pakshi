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
  hash,
  type Jobs,
  type Limits,
  type Module,
  nightly,
  Refusal,
  type ShownEmail as ShownKind,
  type Site,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { discardDraft, drafts, openDraft, saveDraft, savedDocument } from "./changing/drafts.ts";
import { previewDraft } from "./changing/draw.ts";
import { readLogo, setLogo } from "./changing/logo.ts";
import { changing } from "./changing/operations.ts";
import type { ReadMedia } from "./changing/pictures.ts";
import { draftThing, emailThing, logoThing } from "./changing/things.ts";
import { email } from "./contract/index.ts";
import { shortenRetention } from "./delivery/archive.ts";
import type { Delivery } from "./delivery/delivery.ts";
import { history, summary } from "./delivery/history.ts";
import {
  deliver,
  deliverJob,
  ShownEmail,
  type StillAllowed,
  uncertainDelivery,
} from "./delivery/jobs.ts";
import { type CanReadSource, sourceFor } from "./delivery/source.ts";
import { standing } from "./delivery/standing.ts";
import { tidy, tidyJob } from "./delivery/tidy.ts";
import { Email } from "./email.ts";
import { namedLetter } from "./named.ts";
import { approvalPictures, dispatch, dispatchJob } from "./sending/dispatch.ts";
import { countVisitorEmail } from "./sending/limits.ts";
import { siteParts } from "./sending/parts.ts";
import type { StaffAddresses } from "./staff-addresses.ts";
import { migrations } from "./tables.ts";
import { forStaff } from "./texts/staff/index.ts";

// Even a future or blocked job may have run on the original site since this copy.
const approvedJob = `name = '${dispatchJob._tag}' OR
  (name = '${deliverJob._tag}' AND json_type(payload, '$.approvedAccountId') IS NOT NULL)`;

const readEmail = Schema.decodeUnknownSync(ShownEmail);

/** An email about an email could fail for the same reason, and most of these are a wrong address. */
const explainJob: ExplainJob = (name, payload) => {
  if (name === tidyJob._tag)
    return { isQuiet: true, needs: "settings.edit", title: forStaff.said("job.tidy") };
  if (name === dispatchJob._tag)
    return { isQuiet: true, needs: "settings.edit", title: forStaff.said("job.dispatch") };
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

const send = Effect.fnUntraced(function* (
  input: InputOf<typeof email, "send"> | InputOf<typeof email, "send_named">,
) {
  const { extension, release } = yield* Call;
  const { to, replyTo, unsubscribe } = input;
  if (typeof to === "string") yield* countVisitorEmail;
  else if (to.staff !== "staff.edit" && !permissionsIn(release.definition).has(to.staff))
    return yield* new Refusal({
      code: "invalid",
      fields: ["to"],
      message: `"${to.staff}" isn't a permission of this site.`,
    });
  const headers = { replyTo: replyTo ?? undefined, unsubscribe: unsubscribe ?? undefined };
  const service = yield* Email;
  if ("message" in input) {
    const key = yield* hash("message", extension ?? "", input.message, input.once);
    const destination =
      typeof to === "string"
        ? yield* hash(key, "address", to.trim())
        : yield* hash(key, "staff", to.staff);
    return yield* service.send({
      to,
      ...headers,
      ...(yield* namedLetter(input)),
      once: { key, destination },
      secret: false,
    });
  }
  const { subject, parts, once, secret } = input;
  yield* service.send({
    to,
    subject,
    parts: yield* siteParts(parts),
    language: null,
    ...headers,
    secret: secret && { until: null },
    once: once === null ? undefined : `site:${extension ?? ""}:${once}`,
  });
});

type ReviewAudience<Services> = (
  request: InputOf<typeof email, "preview_audience">,
) => Effect.Effect<
  typeof email.operations.preview_audience.output.Type & {
    readonly check: Effect.Effect<void, Refusal, Database>;
  },
  Refusal,
  Services | Call
>;

type Needed = Bucket | Database | Delivery | Email | Files | Jobs | Limits | Site | StaffAddresses;

/** `emails` are those of all modules, for the page on which staff change their words. */
export const emailModule = <Services>(
  emails: () => readonly ShownKind<Services>[],
  {
    canReadSource = () => Effect.succeed(false),
    readMedia = () => Effect.succeed([]),
    stillAllowed = () => Effect.succeed(false),
    reviewAudience = () =>
      Effect.fail(new Refusal({ code: "not_allowed", message: "No audience is available." })),
  }: {
    readonly canReadSource?: CanReadSource<Services>;
    readonly readMedia?: ReadMedia<Services>;
    readonly stillAllowed?: StillAllowed;
    readonly reviewAudience?: ReviewAudience<Services>;
  } = {},
): Module<Needed | Services> =>
  defineModule(email, {
    migrations,
    goesLive: shortenRetention,
    backup: {
      without: ["email_batches", "email_copies", "email_recipients", "email_discard", "email_scan"],
      afterwards: [
        `DELETE FROM pakshi_jobs WHERE ${approvedJob}`,
        `DELETE FROM pakshi_jobs_failed WHERE ${approvedJob}`,
        `DELETE FROM files_used WHERE collection = '${approvalPictures}'`,
        "DELETE FROM email_sources WHERE delivery NOT IN (SELECT id FROM email_deliveries)",
      ],
    },
    handlers: {
      send,
      send_named: send,
      history,
      summary,
      source: sourceFor(canReadSource),
      standing: () => standing,
      ...changing(emails, readMedia),
      drafts,
      open_draft: openDraft(readMedia),
      save_draft: saveDraft(readMedia),
      discard_draft: discardDraft,
      preview_draft: previewDraft(readMedia),
      preview_audience: Effect.fn("email.previewAudience")(function* (
        request: InputOf<typeof email, "preview_audience">,
      ) {
        yield* savedDocument(request);
        const { counts, comparison, check } = yield* reviewAudience(request);
        yield* transaction(Effect.andThen(savedDocument(request), check));
        return { counts, comparison };
      }),
      logo: () => readLogo,
      set_logo: setLogo,
    },
    jobs: [
      doing(dispatchJob, dispatch),
      doing(deliverJob, (asked) => deliver(asked, stillAllowed)),
      doing(tidyJob, tidy),
    ],
    schedules: (site) => [nightly(tidyJob, site)],
    things: {
      email: emailThing(emails),
      email_logo: logoThing,
      email_draft: draftThing,
      email_draft_test: (input) => draftThing(input),
    },
    explainJob,
    explainMany: {
      [deliverJob._tag]: {
        title: (count) => forStaff.said("job.many", { count }),
        separate: (reason) => Equal.equals(reason, uncertainDelivery),
      },
    },
  });
