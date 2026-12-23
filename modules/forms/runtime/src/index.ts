import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import type { Email } from "@pakshi/email-service";
import { makeDelivery } from "@repo/delivery";
import {
  Answers,
  initialQuestions,
  validateQuestions,
  Submission,
  SubmissionDetail,
  type Draft,
  type DraftResult,
  type FormDefinition,
  type FormsConfig,
  type FormSummary,
  type InboxChange,
  type InboxPage,
  type InboxQuery,
  type PublishedForm,
  type PublishInput,
  type PublishResult,
  type SubmitInput,
  type SubmitResult,
} from "@repo/forms-contract";
import { Clock, Effect, Schema, SchemaTransformation } from "effect";

import * as Csv from "./export.js";
import * as Inbox from "./inbox.js";
import * as Replay from "./replay.js";
import * as Retention from "./retention.js";
import * as Uploads from "./uploads.js";
import { validateAnswers } from "./validation.js";

export type FormWebhook = (event: {
  readonly deliveryId: string;
  readonly destination: string;
  readonly data: Pick<
    SubmissionDetail,
    "form" | "receipt" | "revision" | "locale" | "submittedAt" | "answers" | "attachments"
  >;
}) => Effect.Effect<void, string>;

interface FormsOptions {
  webhook?: FormWebhook | undefined;
  db: Pick<D1Database, "prepare" | "batch">;
  options: FormsConfig;
  replaySecret?: string | undefined;
  files?: Uploads.Files | undefined;
  email?: Email | Pick<Email, "status" | "statuses">;
}

export class InvalidFormsConfig extends Schema.TaggedError<
  InvalidFormsConfig,
  { readonly brand: unique symbol }
>()("InvalidFormsConfig", { message: Schema.String }) {}

const { questions: questionList, ...fields } = Submission.fields;
const questions = Schema.fromJsonString(questionList);
const encodeQuestions = Schema.encodeSync(questions);
const decodeQuestions = Schema.decodeUnknownSync(questions);

const answers = Schema.fromJsonString(Answers);
const locale = Schema.OptionFromNullOr(Schema.String).pipe(
  Schema.decodeTo(fields.locale, SchemaTransformation.optionFromOptionalKey<string>().flip()),
);
const rowFields = { ...fields, answers, locale };
const submission = { ...rowFields, questions };
const flags = { read: Schema.BooleanFromBit, archived: Schema.BooleanFromBit };
const decodeSubmission = Schema.decodeUnknownSync(Schema.Struct(submission));
const decodeDetail = Schema.decodeUnknownSync(
  Schema.Struct({
    ...submission,
    ...flags,
    attachments: Schema.fromJsonString(SubmissionDetail.fields.attachments),
  }),
);
const decodeRows = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ ...rowFields, ...flags })),
);
const decodeCount = Schema.decodeUnknownSync(Schema.Struct({ unread: Schema.Natural }));

function publishedForm(
  { features, locales }: FormDefinition,
  revision: number,
  questions: PublishedForm["questions"],
): PublishedForm {
  return {
    revision,
    questions,
    ...(features && { features }),
    ...(locales && { locales }),
  };
}

type Attempt = { revision: number; questions: string } & ({ receipt: null } | Replay.Previous);

export function makeForms({ db, options, email, files, replaySecret, webhook }: FormsOptions) {
  const sender = email && "enqueue" in email ? email : undefined;
  const definitions = new Map(Object.entries(options.definitions));
  const webhooks =
    options.webhook && webhook
      ? makeDelivery(db, "webhook", {
          send: Effect.fnUntraced(function* ({ deliveryId, receipt, destination }) {
            const row = yield* Effect.promise(() => db.prepare(Inbox.detail).bind(receipt).first());
            if (!row) return;
            const { form, revision, locale, submittedAt, answers, attachments } = decodeDetail(row);
            yield* webhook({
              deliveryId,
              destination,
              data: {
                form,
                receipt,
                revision,
                ...(locale && { locale }),
                submittedAt,
                answers,
                attachments,
              },
            });
          }),
        })
      : undefined;

  const get = Effect.fnUntraced(function* (name: string): Effect.fn.Return<PublishedForm | null> {
    const definition = definitions.get(name);
    if (!definition) return null;
    const row = yield* Effect.promise(() =>
      db
        .prepare(`SELECT revision, questions FROM forms_revisions
          WHERE form = ? ORDER BY revision DESC LIMIT 1`)
        .bind(name)
        .first<{ revision: number; questions: string }>(),
    );
    return row && publishedForm(definition, row.revision, decodeQuestions(row.questions));
  });

  const prepareInitialization = Effect.fnUntraced(function* () {
    if (options.webhook && !webhooks) {
      return yield* new InvalidFormsConfig({
        message: "Connect the configured Forms webhook on the Runtime.",
      });
    }
    if (webhooks) yield* webhooks.initialize();
    if (options.notify && !sender) {
      return yield* new InvalidFormsConfig({
        message: `forms.notify requires Email for ${options.notify}.`,
      });
    }
    const localeColumn = db.prepare(
      "SELECT 1 FROM pragma_table_info('forms_submissions') WHERE name = 'locale'",
    );
    const schema = yield* Effect.promise(() =>
      db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS forms_revisions (
          form TEXT NOT NULL,
          revision INTEGER NOT NULL,
          questions TEXT NOT NULL,
          PRIMARY KEY (form, revision)
        ) STRICT`),
        db.prepare(`CREATE TABLE IF NOT EXISTS forms_drafts (
          form TEXT PRIMARY KEY,
          version INTEGER NOT NULL,
          questions TEXT NOT NULL
        ) STRICT`),
        db.prepare(`CREATE TABLE IF NOT EXISTS forms_submissions (
          receipt TEXT PRIMARY KEY,
          form TEXT NOT NULL,
          revision INTEGER NOT NULL,
          idempotency_key TEXT NOT NULL,
          owner TEXT NOT NULL,
          answers TEXT NOT NULL,
          submitted_at INTEGER NOT NULL,
          locale TEXT,
          UNIQUE (form, idempotency_key),
          FOREIGN KEY (form, revision) REFERENCES forms_revisions(form, revision)
        ) STRICT`),
        db.prepare(`CREATE INDEX IF NOT EXISTS forms_recent
          ON forms_submissions(submitted_at DESC, receipt DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS forms_by_form
          ON forms_submissions(form, submitted_at DESC, receipt DESC)`),
        ...Inbox.schema.map((sql) => db.prepare(sql)),
        db.prepare(Retention.policies),
        db.prepare(Retention.tombstones),
        db.prepare(Uploads.table),
        db.prepare(Uploads.pending),
        localeColumn,
      ]),
    );
    if (!schema.at(-1)?.results.length) {
      yield* Effect.promise(async () => {
        try {
          await db.prepare("ALTER TABLE forms_submissions ADD COLUMN locale TEXT").run();
        } catch (error) {
          // Another initializer can add the column between the schema check and ALTER.
          if (!(await localeColumn.first())) throw error;
        }
      });
    }

    const seeds: D1PreparedStatement[] = [];
    for (const [name, definition] of definitions) {
      if (definition.controls.includes("file") && !files) {
        return yield* new InvalidFormsConfig({
          message: `${name} requires FORM_FILES for file questions.`,
        });
      }
      if (!name.trim()) return yield* new InvalidFormsConfig({ message: "Provide a form ID." });
      const current = yield* get(name);
      const initial = current?.questions ?? initialQuestions(definition);
      const errors = validateQuestions(definition, initial);
      if (errors.size) {
        const details = Array.from(errors, ([id, reason]) => `${name}.${id} ${reason}`);
        return yield* new InvalidFormsConfig({ message: details.join("\n") });
      }
      if (!current) {
        const encoded = encodeQuestions(initial);
        seeds.push(
          db
            .prepare(`INSERT INTO forms_revisions (form, revision, questions)
              VALUES (?, 1, ?) ON CONFLICT DO NOTHING`)
            .bind(name, encoded),
          db
            .prepare(`INSERT INTO forms_drafts (form, version, questions)
              VALUES (?, 1, ?) ON CONFLICT DO NOTHING`)
            .bind(name, encoded),
        );
      }
    }
    return {
      seed: seeds.length ? Effect.asVoid(Effect.promise(() => db.batch(seeds))) : Effect.void,
    };
  });

  const overview = Effect.fnUntraced(function* (): Effect.fn.Return<FormSummary[]> {
    const rows = yield* Effect.promise(() =>
      db
        .prepare(`SELECT form, revision, questions FROM forms_revisions
          JOIN (SELECT form, max(revision) AS revision FROM forms_revisions GROUP BY form)
          USING (form, revision) ORDER BY form`)
        .all<{ form: string; revision: number; questions: string }>(),
    );
    return rows.results.flatMap(({ form, revision, questions }) => {
      const definition = definitions.get(form);
      if (!definition) return [];
      return [
        {
          id: form,
          ...publishedForm(definition, revision, decodeQuestions(questions)),
          controls: definition.controls,
          required: definition.required,
          notification: options.notify ?? null,
          ...(options.webhook && { webhook: options.webhook }),
          operations: replaySecret ? ["export", "retention"] : ["export"],
        },
      ];
    });
  });

  const draft = Effect.fnUntraced(function* (name: string): Effect.fn.Return<Draft | null> {
    if (!definitions.has(name)) return null;
    const row = yield* Effect.promise(() =>
      db
        .prepare("SELECT version, questions FROM forms_drafts WHERE form = ?")
        .bind(name)
        .first<{ version: number; questions: string }>(),
    );
    return row && { version: row.version, questions: decodeQuestions(row.questions) };
  });

  const saveDraft = Effect.fnUntraced(function* (
    name: string,
    input: Draft,
  ): Effect.fn.Return<DraftResult | null> {
    if (!definitions.has(name)) return null;
    const result = yield* Effect.promise(() =>
      db
        .prepare(`UPDATE forms_drafts SET version = version + 1, questions = ?
          WHERE form = ? AND version = ?`)
        .bind(encodeQuestions(input.questions), name, input.version)
        .run(),
    );
    if (!result.meta.changes) return { status: "conflict" };
    return { status: "saved", draft: { ...input, version: input.version + 1 } };
  });

  const publish = Effect.fnUntraced(function* (
    name: string,
    input: PublishInput,
  ): Effect.fn.Return<PublishResult | null> {
    const definition = definitions.get(name);
    if (!definition) return null;
    const reviewed = yield* draft(name);
    if (reviewed?.version !== input.version) return { status: "conflict" };
    const errors = validateQuestions(definition, reviewed.questions);
    if (errors.size) return { status: "invalid", errors: Object.fromEntries(errors) };
    const [published] = yield* Effect.promise(() =>
      db.batch<{ revision: number }>([
        db
          .prepare(`INSERT INTO forms_revisions (form, revision, questions)
            SELECT form, (SELECT MAX(revision) + 1 FROM forms_revisions WHERE form = ?1), questions
            FROM forms_drafts WHERE form = ?1 AND version = ?2 RETURNING revision`)
          .bind(name, input.version),
        db
          .prepare("UPDATE forms_drafts SET version = version + 1 WHERE form = ? AND version = ?")
          .bind(name, input.version),
        ...(definition.controls.includes("file")
          ? [db.prepare(Uploads.expireObsolete).bind(name)]
          : []),
      ]),
    );
    const row = published?.results[0];
    if (!row) return { status: "conflict" };
    return {
      status: "published",
      form: publishedForm(definition, row.revision, reviewed.questions),
    };
  });

  const attempt = Effect.fnUntraced(function* (
    name: string,
    input: SubmitInput,
    guestId: string,
    keyHash: string,
  ): Effect.fn.Return<PublishedForm | SubmitResult> {
    const definition = definitions.get(name);
    if (!definition) return { status: "invalid", errors: { form: "Unknown form." } };
    const row = yield* Effect.promise(() =>
      db
        .prepare(`SELECT r.revision, r.questions, coalesce(s.receipt, t.receipt) AS receipt,
          coalesce(s.owner, t.owner) AS owner, s.answers, t.answers_mac
          FROM forms_revisions r
          LEFT JOIN forms_submissions s ON s.form = r.form AND s.idempotency_key = ?
          LEFT JOIN forms_tombstones t ON t.form = r.form AND t.key_hash = ?
          WHERE r.form = ? ORDER BY r.revision DESC LIMIT 1`)
        .bind(input.idempotencyKey, keyHash, name)
        .first<Attempt>(),
    );
    if (!row) return { status: "invalid", errors: { form: "Unknown form." } };
    if (row.receipt !== null) {
      if (row.owner !== guestId) return { status: "forbidden" };
      return (yield* Effect.promise(() => Replay.matches(row, input.answers, replaySecret)))
        ? { status: "accepted", receipt: row.receipt }
        : { status: "conflict" };
    }
    const form = publishedForm(definition, row.revision, decodeQuestions(row.questions));
    if (form.revision !== input.revision) return { status: "changed", form };
    return form;
  });

  const submit = Effect.fnUntraced(function* (
    name: string,
    input: SubmitInput,
    guestId: string,
  ): Effect.fn.Return<SubmitResult> {
    const keyHash = yield* Effect.promise(() => Replay.hashKey(input.idempotencyKey));
    const form = yield* attempt(name, input, guestId, keyHash);
    if ("status" in form) return form;
    if (input.locale !== undefined && !form.locales?.includes(input.locale)) {
      return { status: "invalid", errors: { locale: "locale" } };
    }
    const errors = validateAnswers(form.questions, input.answers);
    if (errors.size) return { status: "invalid", errors: Object.fromEntries(errors) };

    const fileAnswers = form.questions
      .filter(({ control, id }) => control === "file" && Object.hasOwn(input.answers, id))
      .map(({ id }) => [id, input.answers[id]] as const);
    const uploads = JSON.stringify(Object.fromEntries(fileAnswers));
    const fileParams = [name, input.revision, guestId, uploads] as const;
    const receipt = crypto.randomUUID();
    const submittedAt = yield* Clock.currentTimeMillis;
    const answers = JSON.stringify(input.answers, Object.keys(input.answers).sort());
    const locale = input.locale ?? form.locales?.[0] ?? null;
    const writes = [
      db
        .prepare(`INSERT INTO forms_submissions
          (receipt, form, revision, idempotency_key, owner, answers, submitted_at, locale)
          SELECT ?5, ?1, ?2, ?6, ?3, ?7, ?8, ?9
          WHERE ?2 = (SELECT MAX(revision) FROM forms_revisions WHERE form = ?1)
            AND NOT EXISTS (SELECT 1 FROM forms_tombstones WHERE form = ?1 AND key_hash = ?10)
            AND NOT EXISTS (${Uploads.missing})
          ON CONFLICT (form, idempotency_key) DO NOTHING`)
        .bind(...fileParams, receipt, input.idempotencyKey, answers, submittedAt, locale, keyHash),
      db
        .prepare(`INSERT INTO forms_inbox (receipt, read, archived)
        SELECT ?, 0, 0 WHERE changes() = 1`)
        .bind(receipt),
    ];
    if (options.notify && sender) {
      writes.push(sender.enqueue({ receipt, form: name, destination: options.notify }));
    }
    if (options.webhook && webhooks) {
      writes.push(webhooks.enqueue({ receipt, form: name, destination: options.webhook }));
    }
    if (fileAnswers.length) writes.push(Uploads.claim(db, receipt, uploads));
    const [insert] = yield* Effect.promise(() => db.batch(writes));
    if (insert?.meta.changes) return { status: "accepted", receipt };
    const concurrent = yield* attempt(name, input, guestId, keyHash);
    if ("status" in concurrent) return concurrent;
    const missing = yield* Effect.promise(() =>
      db
        .prepare(Uploads.missing)
        .bind(...fileParams)
        .all<{ question: string }>(),
    );
    return {
      status: "invalid",
      errors: Object.fromEntries(missing.results.map(({ question }) => [question, "file"])),
    };
  });

  const list = Effect.fnUntraced(function* (): Effect.fn.Return<Submission[]> {
    const rows = yield* Effect.promise(() => db.prepare(Inbox.list).all());
    return rows.results.map((row) => decodeSubmission(row));
  });

  const open = Effect.fnUntraced(function* (
    receipt: string,
  ): Effect.fn.Return<SubmissionDetail | null> {
    const row = yield* Effect.promise(() => db.prepare(Inbox.detail).bind(receipt).first());
    if (!row) return null;
    const notification = email ? yield* email.status(receipt) : null;
    const delivery = webhooks ? yield* webhooks.status(receipt) : null;
    return { ...decodeDetail(row), notification, ...(delivery && { webhook: delivery }) };
  });

  const unreadCount = Effect.fnUntraced(function* () {
    const row = yield* Effect.promise(() => db.prepare(Inbox.unread).first());
    return decodeCount(row).unread;
  });

  const inbox = Effect.fnUntraced(function* (query: InboxQuery): Effect.fn.Return<InboxPage> {
    const [page, count] = yield* Effect.promise(() =>
      db.batch([Inbox.page(db, query), db.prepare(Inbox.unread)]),
    );
    const rows = decodeRows(page?.results);
    const { unread } = decodeCount(count?.results[0]);
    const items = rows.slice(0, Inbox.pageSize);
    const receipts = items.map((row) => row.receipt);
    const statuses = email ? yield* email.statuses(receipts) : undefined;
    const deliveries = webhooks ? yield* webhooks.statuses(receipts) : undefined;
    return {
      items: items.map((row) => {
        const delivery = deliveries?.get(row.receipt);
        return {
          ...row,
          notification: statuses?.get(row.receipt)?.status ?? null,
          ...(delivery && { webhook: delivery.status }),
        };
      }),
      unread,
      nextCursor: rows.length > Inbox.pageSize ? (items.at(-1)?.receipt ?? null) : null,
    };
  });

  const mark = Effect.fnUntraced(function* (receipt: string, change: InboxChange) {
    const result = yield* Effect.promise(() =>
      db
        .prepare(Inbox.mark)
        .bind(change.read ?? null, change.archived ?? null, receipt)
        .run(),
    );
    return result.meta.changes === 1;
  });

  return {
    drainWebhooks: () => webhooks?.drain() ?? Effect.void,
    retryWebhook: (receipt: string) => webhooks?.retry(receipt) ?? Effect.succeed(false),
    ...Retention.makeRetention(db, definitions, replaySecret),
    ...Uploads.makeUploads(db, files, get),
    prepareInitialization,
    initialize: () => Effect.flatMap(prepareInitialization(), ({ seed }) => seed),
    get,
    submit,
    overview,
    draft,
    saveDraft,
    publish,
    list,
    open,
    inbox,
    unreadCount,
    exportCsv: Csv.makeExportCsv(db, get, decodeRows),
    mark,
  };
}
