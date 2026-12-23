import { expect, it } from "@effect/vitest";
import { emailHistory, makeEmail } from "@pakshi/email-runtime";
import type {
  FormDefinition,
  FormsConfig,
  Question,
  SubmitInput,
  SubmitResult,
} from "@repo/forms-contract";
import { makeTestInbox } from "@repo/test-inbox";
import { env } from "cloudflare:workers";
import { Effect, Exit } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { makeForms } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const name = "group-enquiry";
const definition: FormDefinition = {
  controls: ["text", "integer", "date", "choice"],
  required: { email: "text", places: "integer" },
  initialQuestions: [
    { id: "email", control: "text", label: "Contact email", maxLength: 60 },
    { id: "places", control: "integer", label: "Party size", min: 1, max: 10 },
    { id: "date", control: "date", label: "Preferred date" },
  ],
};
const options: FormsConfig = { id: "forms", definitions: { [name]: definition } };
const input = {
  revision: 1,
  idempotencyKey: "first-attempt",
  answers: { email: "visitor@example.com", places: 5 },
};
const time: Question = {
  id: "time",
  label: "When?",
  control: "choice",
  options: ["Morning", "Afternoon"],
  required: true,
};

const setup = Effect.gen(function* () {
  const forms = makeForms({ db: env.DB, options });
  yield* forms.initialize();
  const draft = yield* forms.draft(name);
  if (!draft) throw new Error("Missing initial draft");
  return { forms, draft };
});

const withTimeDraft = Effect.gen(function* () {
  const { forms, draft } = yield* setup;
  const questions = [...draft.questions, time];
  const saved = yield* forms.saveDraft(name, { version: draft.version, questions });
  if (saved?.status !== "saved") throw new Error("Draft was not saved");
  return { forms, questions, reviewed: saved.draft, original: draft.questions };
});

it.effect("simultaneous submissions with one key create one receipt and one delivery", () =>
  Effect.gen(function* () {
    const inbox = makeTestInbox(env.DB);
    const email = makeEmail(env.DB, inbox);
    const forms = makeForms({ db: env.DB, options: { ...options, notify: "duty" }, email });
    yield* inbox.initialize();
    yield* email.initialize();
    yield* forms.initialize();

    const submit = forms.submit(name, input, "visitor");
    const [first, second] = yield* Effect.all([submit, submit], { concurrency: 2 });
    if (first.status !== "accepted") throw new Error(first.status);
    expect(second).toEqual(first);
    expect(yield* forms.list()).toMatchObject([{ receipt: first.receipt, answers: input.answers }]);
    yield* email.drain();
    expect(yield* inbox.list()).toMatchObject([
      { receipt: first.receipt, form: name, destination: "duty" },
    ]);
  }),
);

it.effect("publishing before the commit prevents both the stale submission and its email", () =>
  Effect.gen(function* () {
    const { forms, questions, reviewed } = yield* withTimeDraft;
    const inbox = makeTestInbox(env.DB);
    const email = makeEmail(env.DB, inbox);
    yield* inbox.initialize();
    yield* email.initialize();
    const run = Effect.runPromiseWith(yield* Effect.context());
    const visitor = makeForms({
      db: {
        prepare: (query) => env.DB.prepare(query),
        async batch(statements) {
          await run(forms.publish(name, reviewed));
          return env.DB.batch(statements);
        },
      },
      options: { ...options, notify: "duty" },
      email,
    });

    expect(yield* visitor.submit(name, input, "guest")).toEqual({
      status: "changed",
      form: { revision: 2, questions },
    });
    expect(yield* forms.list()).toEqual([]);
    yield* email.drain();
    expect(yield* inbox.list()).toEqual([]);
  }),
);

it.effect("a failed outbox write rolls back the receipt and leaves the key available", () =>
  Effect.gen(function* () {
    const inbox = makeTestInbox(env.DB);
    const email = makeEmail(env.DB, inbox);
    const forms = makeForms({ db: env.DB, options: { ...options, notify: "duty" }, email });
    yield* forms.initialize();
    const attempt = forms.submit(name, input, "visitor");
    expect(Exit.isFailure(yield* Effect.exit(attempt))).toBe(true);
    expect(yield* forms.list()).toEqual([]);

    yield* email.initialize();
    const saved = yield* attempt;
    if (saved.status !== "accepted") throw new Error(saved.status);
    expect(yield* forms.open(saved.receipt)).toMatchObject({ notification: { status: "pending" } });
  }),
);

it.effect("a key is unique per form and reveals no receipt to another visitor", () =>
  Effect.gen(function* () {
    const forms = makeForms({
      db: env.DB,
      options: { ...options, definitions: { [name]: definition, waitlist: definition } },
    });
    yield* forms.initialize();
    const first = yield* forms.submit(name, input, "visitor");
    expect(first.status).toBe("accepted");
    expect(yield* forms.submit(name, input, "stranger")).toEqual({ status: "forbidden" });
    const second = yield* forms.submit("waitlist", input, "stranger");
    expect(second.status).toBe("accepted");
    expect(second).not.toEqual(first);
    expect(yield* forms.list()).toHaveLength(2);
  }),
);

it.effect(
  "a retry after publication returns its receipt and the inbox keeps the old questions",
  () =>
    Effect.gen(function* () {
      const { forms, questions, reviewed, original } = yield* withTimeDraft;
      const first = yield* forms.submit(name, input, "visitor");
      if (first.status !== "accepted") throw new Error(first.status);

      yield* forms.publish(name, reviewed);
      yield* forms.initialize();
      expect(yield* forms.get(name)).toEqual({ revision: 2, questions });
      expect(
        yield* forms.submit(
          name,
          { ...input, answers: { places: 5, email: "visitor@example.com" } },
          "visitor",
        ),
      ).toEqual(first);
      expect(yield* forms.submit(name, { ...input, answers: {} }, "visitor")).toEqual({
        status: "conflict",
      });
      expect(yield* forms.submit(name, { ...input, idempotencyKey: "new" }, "guest")).toEqual({
        status: "changed",
        form: { revision: 2, questions },
      });
      expect(yield* forms.open(first.receipt)).toMatchObject({
        revision: 1,
        questions: original,
        answers: input.answers,
        notification: null,
      });
      expect(yield* forms.list()).toHaveLength(1);
    }),
);

it.effect("invalid answers report each field without reserving a receipt", () =>
  Effect.gen(function* () {
    const { forms, reviewed } = yield* withTimeDraft;
    yield* forms.publish(name, reviewed);
    const result = yield* forms.submit(
      name,
      {
        ...input,
        revision: 2,
        answers: { email: "  ", places: 11, date: "2025-02-29", time: "Evening", extra: "x" },
      },
      "visitor",
    );
    if (result.status !== "invalid") throw new Error(result.status);
    expect(Object.keys(result.errors).sort()).toEqual(["date", "email", "extra", "places", "time"]);
    expect(yield* forms.list()).toEqual([]);
    const correction = yield* forms.submit(
      name,
      {
        ...input,
        revision: 2,
        answers: { ...input.answers, date: "2028-02-29", time: "Morning" },
      },
      "visitor",
    );
    expect(correction.status).toBe("accepted");
  }),
);

it.effect("staff can correct an incompatible draft without changing the live questions", () =>
  Effect.gen(function* () {
    const { forms, draft } = yield* setup;
    const incomplete = draft.questions.filter((q) => q.id !== "places");
    const saved = yield* forms.saveDraft(name, { version: draft.version, questions: incomplete });
    if (saved?.status !== "saved") throw new Error("Draft was not saved");
    expect(yield* forms.publish(name, saved.draft)).toMatchObject({
      status: "invalid",
      errors: { places: expect.any(String) },
    });
    expect(yield* forms.draft(name)).toEqual(saved.draft);
    expect(yield* forms.get(name)).toEqual({ revision: 1, questions: draft.questions });
    expect(yield* forms.saveDraft(name, draft)).toEqual({ status: "conflict" });
    expect(yield* forms.publish(name, draft)).toEqual({ status: "conflict" });
    const corrected = yield* forms.saveDraft(name, {
      version: saved.draft.version,
      questions: draft.questions,
    });
    expect(corrected?.status).toBe("saved");
  }),
);

it.effect("two publishers reviewing the same draft create one revision", () =>
  Effect.gen(function* () {
    const { forms, reviewed, questions } = yield* withTimeDraft;
    const publish = forms.publish(name, reviewed);
    const results = yield* Effect.all([publish, publish], { concurrency: 2 });
    expect(results).toContainEqual({ status: "conflict" });
    expect(results).toContainEqual({ status: "published", form: { revision: 2, questions } });
    expect(yield* forms.get(name)).toEqual({ revision: 2, questions });
  }),
);

it.effect("a deployment cannot drop a control used by a published question", () =>
  Effect.gen(function* () {
    yield* setup;
    const incompatible = makeForms({
      db: env.DB,
      options: {
        ...options,
        definitions: {
          [name]: {
            ...definition,
            controls: ["text", "integer"],
            initialQuestions: definition.initialQuestions.filter((q) => q.id !== "date"),
          },
        },
      },
    });
    const error = yield* Effect.flip(incompatible.initialize());
    expect(error.message).toContain("group-enquiry.date");
  }),
);

it.effect(
  "the overview shows enabled forms with the latest published questions, excluding drafts",
  () =>
    Effect.gen(function* () {
      const { forms, original, reviewed, questions } = yield* withTimeDraft;
      const other = makeForms({
        db: env.DB,
        options: { ...options, definitions: { retired: definition } },
      });
      yield* other.initialize();
      expect(yield* forms.overview()).toEqual([
        {
          id: name,
          revision: 1,
          questions: original,
          controls: definition.controls,
          required: definition.required,
          notification: null,
          operations: ["export"],
        },
      ]);
      yield* forms.publish(name, reviewed);
      expect(yield* forms.overview()).toMatchObject([{ revision: 2, questions }]);
    }),
);

it.effect("staff share read and archive state without losing concurrent changes", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const other = makeForms({ db: env.DB, options });
    const saved = yield* forms.submit(name, input, "visitor");
    if (saved.status !== "accepted") throw new Error(saved.status);
    const { receipt } = saved;
    expect(yield* other.inbox({ status: "unread" })).toMatchObject({
      items: [
        { receipt, read: false, archived: false, answers: input.answers, notification: null },
      ],
      unread: 1,
    });
    yield* Effect.all(
      [forms.mark(receipt, { read: true }), other.mark(receipt, { archived: true })],
      {
        concurrency: 2,
      },
    );
    yield* other.initialize();
    expect(yield* other.open(receipt)).toMatchObject({ read: true, archived: true });
    expect(yield* forms.inbox({})).toEqual({ items: [], unread: 0, nextCursor: null });
    expect(yield* forms.mark(receipt, { read: false })).toBe(true);
    expect(yield* other.inbox({ status: "archived" })).toMatchObject({
      items: [{ receipt, read: false, archived: true }],
      unread: 0,
    });
    expect(yield* forms.inbox({ status: "unread" })).toMatchObject({ items: [] });
    expect(yield* other.mark(receipt, { archived: false })).toBe(true);
    expect(yield* forms.inbox({})).toMatchObject({ items: [{ receipt }], unread: 1 });
    expect(yield* forms.mark("missing", { read: true })).toBe(false);
  }),
);

it.effect(
  "the unread count covers all forms and pages and excludes archived and erased requests",
  () =>
    Effect.gen(function* () {
      const forms = makeForms({
        db: env.DB,
        options: { ...options, definitions: { [name]: definition, waitlist: definition } },
        replaySecret: crypto.randomUUID(),
      });
      yield* forms.initialize();
      expect(yield* forms.unreadCount()).toBe(0);
      for (let i = 0; i < 26; i++) {
        yield* forms.submit(name, { ...input, idempotencyKey: String(i) }, "visitor");
      }
      const saved = yield* forms.submit("waitlist", input, "visitor");
      if (saved.status !== "accepted") throw new Error(saved.status);
      expect(yield* forms.unreadCount()).toBe(27);
      yield* forms.mark(saved.receipt, { read: true });
      expect(yield* forms.unreadCount()).toBe(26);
      yield* forms.mark(saved.receipt, { read: false, archived: true });
      expect(yield* forms.unreadCount()).toBe(26);
      yield* forms.mark(saved.receipt, { archived: false });
      expect(yield* forms.unreadCount()).toBe(27);
      yield* forms.remove(saved.receipt);
      expect(yield* forms.unreadCount()).toBe(26);
    }),
);

it.effect("search matches literal answers and receipts within a form", () =>
  Effect.gen(function* () {
    const forms = makeForms({
      db: env.DB,
      options: { ...options, definitions: { [name]: definition, waitlist: definition } },
    });
    yield* forms.initialize();
    const special = { ...input, answers: { ...input.answers, email: "O'Connor%_@example.com" } };
    yield* forms.submit("waitlist", special, "member");
    yield* forms.submit(name, { ...input, idempotencyKey: "other" }, "guest");
    const saved = yield* forms.submit(name, special, "visitor");
    if (saved.status !== "accepted") throw new Error(saved.status);
    const { receipt } = saved;
    expect(yield* forms.inbox({ form: name, q: "%_" })).toMatchObject({
      items: [{ receipt }],
      unread: 3,
    });
    expect(yield* forms.inbox({ form: name, q: "o'connor" })).toMatchObject({
      items: [{ receipt }],
    });
    expect(yield* forms.inbox({ q: receipt })).toMatchObject({ items: [{ receipt }] });
    expect(yield* forms.inbox({ q: "email" })).toMatchObject({ items: [] });
  }),
);

it.effect("a cursor survives archiving, deletion and new arrivals", () =>
  Effect.gen(function* () {
    const forms = makeForms({ db: env.DB, options, replaySecret: crypto.randomUUID() });
    yield* forms.initialize();
    const receipts: string[] = [];
    for (let i = 0; i < 30; i++) {
      const saved = yield* forms.submit(name, { ...input, idempotencyKey: String(i) }, "visitor");
      if (saved.status !== "accepted") throw new Error(saved.status);
      receipts.push(saved.receipt);
    }
    const first = yield* forms.inbox({});
    if (!first.nextCursor) throw new Error("Missing inbox cursor");
    yield* forms.mark(first.nextCursor, { archived: true });
    yield* TestClock.adjust("1 second");
    yield* forms.submit(name, input, "visitor");
    const second = yield* forms.inbox({ cursor: first.nextCursor });
    expect(second.nextCursor).toBeNull();
    expect(yield* forms.remove(first.nextCursor)).toBe(true);
    expect(yield* forms.inbox({ cursor: first.nextCursor })).toEqual(second);
    expect([...first.items, ...second.items].map((row) => row.receipt).sort()).toEqual(
      receipts.sort(),
    );
  }),
);

it.effect("the inbox keeps earlier delivery statuses after notifications are disabled", () =>
  Effect.gen(function* () {
    const inbox = makeTestInbox(env.DB);
    const email = makeEmail(env.DB, inbox);
    const forms = makeForms({ db: env.DB, options: { ...options, notify: "duty" }, email });
    yield* inbox.initialize();
    yield* email.initialize();
    yield* forms.initialize();
    const saved = yield* forms.submit(name, input, "visitor");
    if (saved.status !== "accepted") throw new Error(saved.status);
    expect(yield* forms.inbox({})).toMatchObject({
      items: [{ receipt: saved.receipt, notification: "pending" }],
    });
    yield* email.drain();

    const disabled = makeForms({ db: env.DB, options, email: emailHistory(env.DB) });
    yield* disabled.initialize();
    yield* TestClock.adjust("1 second");
    const next = yield* disabled.submit(name, { ...input, idempotencyKey: "another" }, "visitor");
    if (next.status !== "accepted") throw new Error(next.status);
    expect(yield* disabled.inbox({})).toMatchObject({
      items: [
        { receipt: next.receipt, notification: null },
        { receipt: saved.receipt, notification: "sent" },
      ],
    });
  }),
);

const routes: Question = {
  id: "routes",
  label: "Pick walks",
  control: "multiChoice",
  options: ["bay", "ridge", "park"],
  optionLabels: { ridge: "High ridge" },
  translations: { fr: { step: "Itinéraire", label: "Balades", optionLabels: { ridge: "Crête" } } },
  required: true,
  step: "Itinerary",
  showWhen: { question: "custom", equals: true },
};
const itinerary: FormDefinition = {
  controls: ["checkbox", "multiChoice", "number"],
  locales: ["en", "fr"],
  features: ["conditions", "steps"],
  required: {},
  initialQuestions: [
    { id: "custom", label: "Custom route?", control: "checkbox" },
    { id: "hours", label: "Hours", control: "number", min: 0.5 },
    routes,
  ],
};
const multilingual: FormsConfig = { id: "forms", definitions: { [name]: itinerary } };

it.effect("the Runtime refuses hidden answers, unsupported locales and invalid selections", () =>
  Effect.gen(function* () {
    const forms = makeForms({ db: env.DB, options: multilingual });
    yield* forms.initialize();
    const submit = (answers: SubmitInput["answers"], locale = "fr") =>
      forms.submit(name, { ...input, answers, locale }, "visitor");

    expect(yield* submit({ custom: false, routes: ["bay"], hours: 0, departed: true })).toEqual({
      status: "invalid",
      errors: { routes: "hidden", hours: "min", departed: "unknown" },
    });
    expect(yield* submit({ custom: true, routes: ["bay", "bay"] })).toEqual({
      status: "invalid",
      errors: { routes: "multiChoice" },
    });
    expect(yield* submit({ custom: true })).toEqual({
      status: "invalid",
      errors: { routes: "required" },
    });
    expect(yield* submit({ custom: false }, "es")).toEqual({
      status: "invalid",
      errors: { locale: "locale" },
    });
    expect(yield* submit({ custom: false })).toMatchObject({ status: "accepted" });
    expect(yield* forms.list()).toMatchObject([{ answers: { custom: false }, locale: "fr" }]);
  }),
);

it.effect("a site must support the steps used in a draft before staff can publish it", () =>
  Effect.gen(function* () {
    const restricted = makeForms({
      db: env.DB,
      options: {
        ...multilingual,
        definitions: {
          [name]: {
            ...itinerary,
            features: ["conditions"],
            initialQuestions: itinerary.initialQuestions.filter((q) => q.id !== "routes"),
          },
        },
      },
    });
    yield* restricted.initialize();
    const draft = yield* restricted.draft(name);
    if (!draft) throw new Error("Missing draft");
    const saved = yield* restricted.saveDraft(name, {
      version: draft.version,
      questions: itinerary.initialQuestions,
    });
    if (saved?.status !== "saved") throw new Error("Draft was not saved");
    expect(yield* restricted.publish(name, saved.draft)).toMatchObject({
      status: "invalid",
      errors: { routes: expect.any(String) },
    });
    expect(yield* restricted.get(name)).toMatchObject({ revision: 1 });
    expect(yield* restricted.draft(name)).toEqual(saved.draft);

    const forms = makeForms({ db: env.DB, options: multilingual });
    yield* forms.initialize();
    const revision = { revision: 2, features: ["conditions", "steps"], locales: ["en", "fr"] };
    expect(yield* forms.publish(name, saved.draft)).toMatchObject({
      status: "published",
      form: revision,
    });
    expect(yield* forms.get(name)).toMatchObject(revision);
    expect(yield* forms.overview()).toMatchObject([revision]);
    expect(yield* forms.submit(name, input, "visitor")).toMatchObject({
      status: "changed",
      form: revision,
    });
    const error = yield* Effect.flip(restricted.initialize());
    expect(error.message).toContain("group-enquiry.routes");
  }),
);

it.effect(
  "a retry compares selections as a set and preserves the original translated questions",
  () =>
    Effect.gen(function* () {
      const forms = makeForms({ db: env.DB, options: multilingual });
      yield* forms.initialize();
      const answers = { custom: true, hours: 1.5, routes: ["ridge", "bay"] };
      const request = { ...input, answers, locale: "fr" };
      const first = yield* forms.submit(name, request, "visitor");
      if (first.status !== "accepted") throw new Error(first.status);

      const draft = yield* forms.draft(name);
      if (!draft) throw new Error("Missing draft");
      const saved = yield* forms.saveDraft(name, {
        version: draft.version,
        questions: draft.questions.filter((question) => question.id !== "routes"),
      });
      if (saved?.status !== "saved") throw new Error("Draft was not saved");
      const published = yield* forms.publish(name, saved.draft);
      if (published?.status !== "published") throw new Error("Draft was not published");

      const reordered = {
        ...request,
        answers: { routes: ["bay", "ridge"], hours: 1.5, custom: true },
      };
      expect(yield* forms.submit(name, reordered, "visitor")).toEqual(first);
      expect(yield* forms.submit(name, reordered, "stranger")).toEqual({ status: "forbidden" });
      const different = { ...request, answers: { ...answers, routes: ["bay"] } };
      expect(yield* forms.submit(name, different, "visitor")).toEqual({ status: "conflict" });
      const summary = { receipt: first.receipt, revision: 1, locale: "fr", answers };
      expect(yield* forms.inbox({})).toMatchObject({ items: [summary] });
      const historic = { ...summary, questions: itinerary.initialQuestions };
      expect(yield* forms.list()).toMatchObject([historic]);
      expect(yield* forms.open(first.receipt)).toMatchObject(historic);
    }),
);

it.effect("requests accepted by an earlier Runtime stay visible across an upgrade", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const marked = yield* forms.submit(name, input, "visitor");
    if (marked.status !== "accepted") throw new Error(marked.status);
    yield* forms.mark(marked.receipt, { read: true });

    const receipt = crypto.randomUUID();
    yield* Effect.promise(() =>
      env.DB.prepare(`INSERT INTO forms_submissions
        (receipt,form,revision,idempotency_key,owner,answers,submitted_at)
        VALUES (?, ?, 1, 'earlier', 'visitor', ?, 2)`)
        .bind(receipt, name, JSON.stringify(input.answers))
        .run(),
    );
    expect(yield* forms.inbox({ status: "unread" })).toMatchObject({
      unread: 1,
      items: [{ receipt }],
    });
    yield* forms.initialize();
    expect(yield* forms.open(receipt)).toMatchObject({ answers: input.answers });
    yield* forms.mark(receipt, { read: true });
    expect(yield* forms.unreadCount()).toBe(0);
  }),
);

it.effect(
  "an incompatible installation identifies the Forms migration and leaves the inbox readable",
  () =>
    Effect.gen(function* () {
      const { forms } = yield* setup;
      yield* forms.submit(name, input, "visitor");
      yield* Effect.promise(() =>
        env.DB.prepare(
          "UPDATE module_migrations SET checksum='different' WHERE owner='forms' AND id=2",
        ).run(),
      );
      const error = yield* Effect.flip(forms.initialize());
      expect(error).toMatchObject({ _tag: "MigrationError", owner: "forms", id: 2 });
      expect(yield* forms.unreadCount()).toBe(1);
    }),
);

it.effect.each(["before locales", "with French receipts"])(
  "an upgrade preserves submissions saved %s and applies the default locale only to new ones",
  (installation) =>
    Effect.gen(function* () {
      const db = env.DB;
      const receipt = crypto.randomUUID();
      const questions = [{ id: "custom", label: "Custom route?", control: "checkbox" }];
      yield* Effect.promise(() =>
        db.batch([
          db.prepare(`CREATE TABLE forms_revisions (
            form TEXT NOT NULL, revision INTEGER NOT NULL, questions TEXT NOT NULL,
            PRIMARY KEY (form, revision)
          ) STRICT`),
          db
            .prepare("INSERT INTO forms_revisions VALUES (?, 1, ?)")
            .bind(name, JSON.stringify(questions)),
          db.prepare(`CREATE TABLE forms_submissions (
            receipt TEXT PRIMARY KEY, form TEXT NOT NULL, revision INTEGER NOT NULL,
            idempotency_key TEXT NOT NULL, owner TEXT NOT NULL, answers TEXT NOT NULL, submitted_at INTEGER NOT NULL,
            UNIQUE (form, idempotency_key), FOREIGN KEY (form, revision) REFERENCES forms_revisions(form, revision)
          ) STRICT`),
          db
            .prepare(
              `INSERT INTO forms_submissions VALUES (?, ?, 1, ?, 'visitor', '{"custom":false}', 1)`,
            )
            .bind(receipt, name, input.idempotencyKey),
        ]),
      );
      const french = installation === "with French receipts";
      if (french) {
        yield* Effect.promise(() =>
          db.batch([
            db.prepare("ALTER TABLE forms_submissions ADD COLUMN locale TEXT"),
            db.prepare("UPDATE forms_submissions SET locale='fr'"),
            db.prepare(`CREATE TABLE forms_inbox (
              receipt TEXT PRIMARY KEY REFERENCES forms_submissions(receipt),
              read INTEGER NOT NULL, archived INTEGER NOT NULL
            ) STRICT`),
            db.prepare("INSERT INTO forms_inbox VALUES (?, 1, 0)").bind(receipt),
            db.prepare(
              "CREATE INDEX forms_unread ON forms_inbox(read) WHERE read=0 AND archived=0",
            ),
          ]),
        );
      }

      const forms = makeForms({ db, options: multilingual });
      yield* Effect.all([forms.initialize(), forms.initialize()], { concurrency: 2 });
      expect(yield* forms.unreadCount()).toBe(french ? 0 : 1);
      const previous = { ...input, answers: { custom: false } };
      expect(yield* forms.submit(name, previous, "visitor")).toEqual({
        status: "accepted",
        receipt,
      });
      expect(yield* forms.list()).toStrictEqual([
        {
          form: name,
          revision: 1,
          receipt,
          answers: previous.answers,
          submittedAt: 1,
          questions,
          ...(french && { locale: "fr" }),
        },
      ]);
      const next = yield* forms.submit(name, { ...previous, idempotencyKey: "fresh" }, "visitor");
      if (next.status !== "accepted") throw new Error(next.status);
      expect(yield* forms.open(next.receipt)).toMatchObject({ locale: "en" });
    }),
);

it.effect("deletion hides the receipt but keeps the owner's retry valid across publication", () =>
  Effect.gen(function* () {
    const config = { db: env.DB, options: multilingual, replaySecret: crypto.randomUUID() };
    const forms = makeForms(config);
    yield* forms.initialize();
    const answers = { custom: true, routes: ["bay", "ridge"] };
    const request = { ...input, answers };
    const saved = yield* forms.submit(name, request, "visitor");
    if (saved.status !== "accepted") throw new Error(saved.status);
    const { receipt } = saved;
    yield* forms.mark(receipt, { read: true, archived: true });
    expect(yield* forms.remove(receipt)).toBe(true);
    expect(yield* forms.remove(receipt)).toBe(false);
    expect(yield* forms.mark(receipt, { read: false })).toBe(false);
    expect(yield* forms.open(receipt)).toBeNull();
    expect(yield* forms.inbox({ status: "all" })).toEqual({
      items: [],
      unread: 0,
      nextCursor: null,
    });

    yield* forms.publish(name, { version: 1 });
    const reopened = makeForms(config);
    yield* reopened.initialize();
    const retry = { ...request, answers: { routes: ["ridge", "bay"], custom: true } };
    expect(yield* reopened.submit(name, retry, "visitor")).toEqual(saved);
    expect(yield* reopened.submit(name, retry, "other")).toEqual({ status: "forbidden" });
    expect(yield* reopened.submit(name, input, "visitor")).toEqual({ status: "conflict" });
    const otherSecret = makeForms({ ...config, replaySecret: crypto.randomUUID() });
    expect(yield* otherSecret.submit(name, retry, "visitor")).toEqual({ status: "conflict" });
    expect(yield* reopened.list()).toEqual([]);
  }),
);

it.effect("a concurrent save and deletion cannot let a second submission reuse the key", () =>
  Effect.gen(function* () {
    const inbox = makeTestInbox(env.DB);
    const email = makeEmail(env.DB, inbox);
    const config = {
      options: { ...options, notify: "duty" },
      email,
      replaySecret: crypto.randomUUID(),
    };
    const forms = makeForms({ db: env.DB, ...config });
    yield* inbox.initialize();
    yield* email.initialize();
    yield* forms.initialize();
    const run = Effect.runPromiseWith(yield* Effect.context());
    let first: SubmitResult | undefined;
    const concurrent = makeForms({
      ...config,
      db: {
        prepare: (query) => env.DB.prepare(query),
        async batch(statements) {
          first = await run(forms.submit(name, input, "visitor"));
          if (first.status !== "accepted") throw new Error(first.status);
          await run(forms.remove(first.receipt));
          return env.DB.batch(statements);
        },
      },
    });
    const result = yield* concurrent.submit(name, input, "visitor");
    expect(result).toEqual(first);
    expect(yield* forms.list()).toEqual([]);
    yield* email.drain();
    expect(yield* inbox.list()).toEqual([]);
  }),
);

it.effect("without a replay secret deletion leaves the submission intact", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const saved = yield* forms.submit(name, input, "visitor");
    if (saved.status !== "accepted") throw new Error(saved.status);
    expect(Exit.isFailure(yield* Effect.exit(forms.remove(saved.receipt)))).toBe(true);
    expect(yield* forms.open(saved.receipt)).toMatchObject({ answers: input.answers });
  }),
);

it.effect("retention applies to existing submissions independently of drafts and publication", () =>
  Effect.gen(function* () {
    const { forms, reviewed } = yield* withTimeDraft;
    const saved = yield* forms.submit(name, input, "visitor");
    if (saved.status !== "accepted") throw new Error(saved.status);
    const staff = makeForms({ db: env.DB, options, replaySecret: crypto.randomUUID() });
    expect(yield* staff.retention("missing")).toBeNull();
    expect(yield* staff.setRetention("missing", 30, null)).toBeNull();
    expect(yield* staff.retention(name)).toEqual({ days: null });
    yield* TestClock.adjust("90 days");
    expect(yield* staff.expire()).toBe(0);
    expect(yield* staff.setRetention(name, 365, null)).toBe(true);
    expect(yield* staff.expire()).toBe(0);
    expect(yield* staff.draft(name)).toEqual(reviewed);
    expect(yield* staff.setRetention(name, 90, 365)).toBe(true);
    expect((yield* forms.publish(name, reviewed))?.status).toBe("published");
    yield* staff.initialize();
    expect(yield* staff.retention(name)).toEqual({ days: 90 });
    expect(yield* staff.expire()).toBe(1);
    expect(yield* staff.open(saved.receipt)).toBeNull();
    expect(yield* staff.submit(name, input, "visitor")).toEqual(saved);
  }),
);

it.effect(
  "a stale policy change cannot restart deletion after another coordinator stopped it",
  () =>
    Effect.gen(function* () {
      const { forms } = yield* setup;
      yield* forms.setRetention(name, 30, null);
      yield* forms.setRetention(name, null, 30);
      expect(yield* forms.setRetention(name, 90, 30)).toBe(false);
      expect(yield* forms.retention(name)).toEqual({ days: null });
    }),
);

it.effect("each tick expires at most 25 due receipts and keeps the other form untouched", () =>
  Effect.gen(function* () {
    const forms = makeForms({
      db: env.DB,
      options: { ...options, definitions: { [name]: definition, waitlist: definition } },
      replaySecret: crypto.randomUUID(),
    });
    yield* forms.initialize();
    yield* forms.setRetention(name, 30, null);
    yield* forms.submit("waitlist", input, "visitor");
    for (let i = 0; i < 26; i++) {
      yield* forms.submit(name, { ...input, idempotencyKey: String(i) }, "visitor");
    }
    yield* TestClock.adjust("29 days");
    expect(yield* forms.expire()).toBe(0);
    yield* forms.submit(name, input, "visitor");
    yield* TestClock.adjust("1 day");
    expect(yield* forms.expire()).toBe(25);
    expect(yield* forms.expire()).toBe(1);
    expect(yield* forms.expire()).toBe(0);
    expect(yield* forms.list()).toMatchObject([{ form: name }, { form: "waitlist" }]);
  }),
);

it.effect("disabling retention before the expiry commit preserves the submission", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const saved = yield* forms.submit(name, input, "visitor");
    if (saved.status !== "accepted") throw new Error(saved.status);
    yield* forms.setRetention(name, 30, null);
    yield* TestClock.adjust("31 days");
    const run = Effect.runPromiseWith(yield* Effect.context());
    const scheduler = makeForms({
      options,
      replaySecret: crypto.randomUUID(),
      db: {
        prepare: (query) => env.DB.prepare(query),
        async batch(statements) {
          await run(forms.setRetention(name, null, 30));
          return env.DB.batch(statements);
        },
      },
    });
    expect(yield* scheduler.expire()).toBe(0);
    expect(yield* forms.retention(name)).toEqual({ days: null });
    expect(yield* forms.open(saved.receipt)).toMatchObject({ answers: input.answers });
  }),
);
