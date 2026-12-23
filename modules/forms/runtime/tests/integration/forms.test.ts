import { expect, it } from "@effect/vitest";
import { emailHistory, makeEmail } from "@pakshi/email-runtime";
import type { FormDefinition, FormsConfig, Question } from "@repo/forms-contract";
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

it.effect("a cursor keeps same-time submissions reachable after archiving and new arrivals", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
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
