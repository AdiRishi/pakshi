import { Email } from "@pakshi/email-service";
import {
  Caller,
  Database,
  defineModule,
  Environment,
  Files,
  handleJob,
  InvalidRelease,
  JobRefused,
  Jobs,
  Limiter,
  operation,
  screen,
  Secrets,
  staffOperation,
  staffRequest,
  type RequestHandler,
} from "@pakshi/runtime";
import { EmailAddress } from "@repo/email-contract";
import {
  Channel,
  Draft,
  DraftResult,
  ExportQuery,
  FormsOptions,
  FormSummary,
  InboxPage,
  InboxQuery,
  PublishedForm,
  PublishResult,
  Retention,
  SubmissionDetail,
  SubmitInput,
  SubmitResult,
  UploadInput,
  UploadResult,
} from "@repo/forms-contract";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { openDeliveries } from "./deliveries.js";
import { openExport } from "./export.js";
import { openInbox } from "./inbox.js";
import { openQuestions } from "./questions.js";
import { DeleteFiles, openRetention } from "./retention.js";
import { openSubmissions, type Visitor } from "./submit.js";
import { migrations } from "./tables.js";
import { openUploads } from "./uploads.js";
import { openWebhook, simulatedWebhook } from "./webhook.js";

const Named = Schema.Struct({ form: Schema.NonEmptyString });
const Received = Schema.Struct({ receipt: Schema.NonEmptyString });
const Attachment = Schema.Struct({ ...Received.fields, question: Schema.NonEmptyString });
const { days } = Retention.fields;

const decodeSubmission = Schema.decodeUnknownOption(SubmitInput);
const decodeUpload = Schema.decodeUnknownOption(Schema.fromJsonString(UploadInput));
const decodeExport = Schema.decodeUnknownOption(ExportQuery, { onExcessProperty: "error" });
const decodeAttachment = Schema.decodeUnknownOption(Attachment, { onExcessProperty: "error" });
const encodeUpload = Schema.encodeEffect(UploadResult);

const query = (request: Request) => Object.fromEntries(new URL(request.url).searchParams);
const notFound = () => new Response("Not found", { status: 404 });

/** "front-desk" names the setting PAKSHI_FORMS_FRONT_DESK_EMAIL. */
const setting = (destination: string) => destination.toUpperCase().replaceAll("-", "_");

/** Emails staff about a submission. The email leaves out the answers, which are private. */
const notifier = Effect.fnUntraced(function* (destination: string) {
  const email = yield* Effect.serviceOption(Email);
  if (Option.isNone(email))
    return yield* new InvalidRelease({
      message:
        "forms.notify needs Email. Add email() from @pakshi/email to modules in pakshi.config.ts.",
    });
  const { mode } = yield* Environment;
  const to =
    mode === "simulated"
      ? `${destination}@example.com`
      : yield* (yield* Secrets).get(
          setting(destination) + "_EMAIL",
          EmailAddress,
          `the address that receives notifications for "${destination}"`,
        );
  return (receipt: string) =>
    Effect.mapError(
      email.value.deliver({
        to,
        subject: "New form submission",
        text: `Open submission ${receipt} in the staff inbox to read the answers.`,
      }),
      (error) => (error.permanent ? new JobRefused({ message: error.message }) : error),
    );
});

/** Whoever is submitting, or `null` for a caller without a valid guest credential. */
const visitor = Effect.gen(function* () {
  const { guest, address } = yield* Caller;
  const id = yield* guest;
  return id ? ({ guest: id, limitBy: address ?? id } satisfies Visitor) : null;
});

export default defineModule({
  name: "forms",
  options: FormsOptions,
  migrations,
  requiredFiles: "SELECT id FROM forms_uploads WHERE receipt IS NOT NULL",
  permissions: {
    "inbox.read": {
      label: { en: "Read the inbox", fr: "Lire les demandes" },
      help: {
        en: "See and download what visitors send.",
        fr: "Voir et télécharger ce que les visiteurs envoient.",
      },
    },
    "inbox.manage": {
      label: { en: "Manage requests", fr: "Gérer les demandes" },
      help: {
        en: "Archive requests, mark them read and resend notifications.",
        fr: "Archiver les demandes, les marquer comme lues et renvoyer les notifications.",
      },
      needs: "inbox.read",
    },
    "inbox.delete": {
      label: { en: "Delete requests", fr: "Supprimer les demandes" },
      help: {
        en: "Delete requests permanently and choose how long the site keeps them.",
        fr: "Supprimer définitivement des demandes et choisir combien de temps le site les conserve.",
      },
      needs: "inbox.read",
    },
    edit: {
      label: { en: "Edit forms", fr: "Modifier les formulaires" },
      help: {
        en: "Change questions and save drafts.",
        fr: "Modifier les questions et enregistrer des brouillons.",
      },
    },
    publish: {
      label: { en: "Publish forms", fr: "Publier les formulaires" },
      help: {
        en: "Put a saved draft live on the site.",
        fr: "Mettre en ligne un brouillon enregistré.",
      },
    },
  },
  make: Effect.fnUntraced(function* (options) {
    const database = yield* Database;
    const jobs = yield* Jobs;
    const limiter = yield* Limiter;
    const { mode } = yield* Environment;
    const { notify, webhook } = options;

    const questions = openQuestions(database, options);
    const sendWebhook = webhook
      ? mode === "simulated"
        ? simulatedWebhook()
        : yield* openWebhook(yield* Secrets, setting(webhook))
      : null;
    const deliveries = openDeliveries(database, jobs, {
      notification: notify ? yield* notifier(notify) : null,
      webhook:
        sendWebhook &&
        Effect.fnUntraced(function* (receipt, id) {
          const submission = yield* inbox.open(receipt);
          if (submission) yield* sendWebhook(id, submission);
        }),
    });
    const inbox = openInbox(database, deliveries);
    const submit = openSubmissions(database, limiter, questions, deliveries);
    const { upload, download, sweep } = openUploads(database, yield* Files, limiter, questions);
    const retention = openRetention(database, jobs, questions);
    const exportCsv = openExport(database, questions);

    /** `/upload/<form>`, with the file's details in the `input` parameter. */
    const http: RequestHandler = Effect.fnUntraced(function* (request) {
      const { pathname, searchParams } = new URL(request.url);
      const [, action, form = "", ...rest] = pathname.split("/").map(decodeURIComponent);
      if (action !== "upload" || rest.length) return notFound();
      const caller = yield* visitor;
      const input = decodeUpload(searchParams.get("input"));
      const result: UploadResult = !caller
        ? { status: "forbidden" }
        : Option.isNone(input)
          ? { status: "invalid", errors: { form: "file" } }
          : yield* upload(form, input.value, request, caller);
      return Response.json(yield* encodeUpload(result));
    });

    return {
      prepare: questions.prepare,
      ...(deliveries.health && { health: deliveries.health }),
      studio: [
        screen("/inbox", {
          label: { en: "Inbox", fr: "Demandes" },
          icon: "inbox",
          permission: "inbox.read",
          badge: inbox.unread,
        }),
        screen("/forms", {
          label: { en: "Forms", fr: "Formulaires" },
          icon: "list",
          permission: ["edit", "publish"],
        }),
      ],
      site: {
        get: operation(Schema.NonEmptyString, Schema.NullOr(PublishedForm), questions.get),
        submit: operation(
          Schema.Struct({ ...Named.fields, input: Schema.Json }),
          SubmitResult,
          Effect.fnUntraced(function* ({ form, input }) {
            const caller = yield* visitor;
            if (!caller) return { status: "forbidden" } as const;
            // The site passes on what the browser sent, so this is a visitor's mistake.
            const submission = decodeSubmission(input);
            if (Option.isNone(submission))
              return { status: "invalid", errors: { form: "Invalid submission" } } as const;
            return yield* submit(form, submission.value, caller);
          }),
        ),
      },
      http,
      jobs: [...deliveries.handlers, handleJob(DeleteFiles, sweep)],
      schedules: [
        {
          name: "delete-old-requests",
          cron: "*/10 * * * *",
          timezone: "UTC",
          runInPreviews: true,
          run: () => Effect.andThen(retention.expire(), sweep()),
        },
      ],
      staff: {
        list: staffOperation({
          permission: ["inbox.read", "edit", "publish"],
          input: Schema.Null,
          output: Schema.Array(FormSummary),
          run: () => questions.list(),
        }),
        draft: staffOperation({
          permission: ["edit", "publish"],
          input: Named,
          output: Schema.NullOr(Draft),
          run: ({ form }) => questions.draft(form),
        }),
        saveDraft: staffOperation({
          permission: "edit",
          input: Schema.Struct({ ...Named.fields, ...Draft.fields }),
          output: Schema.NullOr(DraftResult),
          run: ({ form, ...draft }) => questions.saveDraft(form, draft),
        }),
        publish: staffOperation({
          permission: "publish",
          input: Schema.Struct({ ...Named.fields, version: Draft.fields.version }),
          output: Schema.NullOr(PublishResult),
          run: ({ form, version }) => questions.publish(form, version),
        }),
        inbox: staffOperation({
          permission: "inbox.read",
          input: InboxQuery,
          output: InboxPage,
          run: inbox.page,
        }),
        open: staffOperation({
          permission: "inbox.read",
          input: Received,
          output: Schema.NullOr(SubmissionDetail),
          run: ({ receipt }) => inbox.open(receipt),
        }),
        mark: staffOperation({
          permission: "inbox.manage",
          input: Schema.Struct({
            ...Received.fields,
            read: Schema.optionalKey(Schema.Boolean),
            archived: Schema.optionalKey(Schema.Boolean),
          }).check(Schema.isMinProperties(2)),
          output: Schema.Struct({ marked: Schema.Boolean }),
          run: ({ receipt, ...change }) =>
            Effect.map(inbox.mark(receipt, change), (marked) => ({ marked })),
        }),
        delete: staffOperation({
          permission: "inbox.delete",
          input: Received,
          output: Schema.Struct({ deleted: Schema.Boolean }),
          run: ({ receipt }) => Effect.map(retention.remove(receipt), (deleted) => ({ deleted })),
        }),
        resend: staffOperation({
          permission: "inbox.manage",
          input: Schema.Struct({ ...Received.fields, channel: Channel }),
          output: Schema.Struct({ resent: Schema.Boolean }),
          run: ({ receipt, channel }) =>
            Effect.map(deliveries.resend(receipt, channel), (resent) => ({ resent })),
        }),
        retention: staffOperation({
          permission: "inbox.delete",
          input: Named,
          output: Schema.NullOr(Retention),
          run: ({ form }) => retention.get(form),
        }),
        setRetention: staffOperation({
          permission: "inbox.delete",
          input: Schema.Struct({ ...Named.fields, days, previous: days }),
          output: Schema.Struct({ saved: Schema.Boolean }),
          run: ({ form, days, previous }) =>
            Effect.map(retention.set(form, days, previous), (saved) => ({ saved })),
        }),
      },
      staffHttp: {
        /** `?form=trip`, with the inbox's `status` and `q` filters. */
        export: staffRequest({
          permission: "inbox.read",
          run: (request) =>
            Option.match(decodeExport(query(request)), {
              onNone: () => Effect.succeed(notFound()),
              onSome: (input) => Effect.map(exportCsv(input), (csv) => csv ?? notFound()),
            }),
        }),
        /** `?receipt=…&question=waiver` */
        attachment: staffRequest({
          permission: "inbox.read",
          run: (request) =>
            Option.match(decodeAttachment(query(request)), {
              onNone: () => Effect.succeed(notFound()),
              onSome: ({ receipt, question }) =>
                Effect.map(download(receipt, question), (file) => file ?? notFound()),
            }),
        }),
      },
    };
  }),
});
