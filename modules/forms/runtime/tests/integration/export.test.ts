import { expect, it } from "@effect/vitest";
import type { Answers, FormDefinition } from "@repo/forms-contract";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { makeForms } from "../../src/index.ts";

const definition: FormDefinition = {
  controls: ["text", "textarea", "number", "multiChoice", "choice", "checkbox"],
  locales: ["en", "fr"],
  required: {},
  initialQuestions: [
    { id: "receipt", label: "Notes", control: "textarea" },
    { id: "amount", label: "Adjustment", control: "number" },
    { id: '=a,"b"', label: "Opt in", control: "checkbox" },
    {
      id: "routes",
      label: "Routes",
      control: "multiChoice",
      options: ["bay,park", "ridge"],
      translations: { fr: { optionLabels: { ridge: "Crête" } } },
    },
  ],
};

const setup = Effect.gen(function* () {
  const forms = makeForms({
    db: env.DB,
    options: { id: "forms", definitions: { trip: definition, other: definition } },
  });
  yield* forms.initialize();
  const submit = Effect.fnUntraced(function* (answers: Answers, form = "trip", revision = 1) {
    const result = yield* forms.submit(
      form,
      { revision, answers, locale: "fr", idempotencyKey: crypto.randomUUID() },
      "guest",
    );
    if (result.status !== "accepted") throw new Error(result.status);
    return result.receipt;
  });
  return { forms, submit };
});

const header = '"receipt","form","revision","locale","submittedAt","read","archived"';

it.effect("only a known form yields a private CSV download, even with no submissions", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    expect(yield* forms.exportCsv({ form: "missing" })).toBeNull();
    const response = yield* forms.exportCsv({ form: "trip" });
    if (!response) throw new Error("Missing CSV");
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe(
      'attachment; filename="submissions.csv"',
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(yield* Effect.promise(() => response.text())).toBe(
      header + ',"answer.=a,""b""","answer.amount","answer.receipt","answer.routes"\r\n',
    );
  }),
);

it.effect("each question keeps one column across revisions, including retired questions", () =>
  Effect.gen(function* () {
    const { forms, submit } = yield* setup;
    const first = yield* submit({
      receipt: 'Café, "north"\r\nnext line',
      amount: -4.5,
      '=a,"b"': false,
      routes: ["ridge", "bay,park"],
    });
    yield* forms.mark(first, { read: true, archived: true });
    const saved = yield* forms.saveDraft("trip", {
      version: 1,
      questions: [
        {
          id: "slot",
          label: "Time",
          control: "choice",
          options: ["pm"],
          optionLabels: { pm: "Afternoon" },
        },
        { id: "receipt", label: "Comments", control: "text" },
      ],
    });
    if (saved?.status !== "saved") throw new Error("Missing draft");
    yield* forms.publish("trip", saved.draft);
    yield* TestClock.adjust("1 second");
    const second = yield* submit({ receipt: " \t=1+1", slot: "pm" }, "trip", 2);

    const response = yield* forms.exportCsv({ form: "trip", status: "all" });
    if (!response) throw new Error("Missing CSV");
    expect(yield* Effect.promise(() => response.text())).toBe(
      header +
        ',"answer.=a,""b""","answer.amount","answer.receipt","answer.routes","answer.slot"\r\n' +
        `"${second}","trip",2,"fr","1970-01-01T00:00:01.000Z",false,false,,,"' \t=1+1",,"pm"\r\n` +
        `"${first}","trip",1,"fr","1970-01-01T00:00:00.000Z",true,true,false,-4.5,"Café, ""north""\r\nnext line","[""ridge"",""bay,park""]",\r\n`,
    );
  }),
);

it.effect(
  "an unread search exports every matching receipt once, newest first, despite deletion",
  () =>
    Effect.gen(function* () {
      const { forms, submit } = yield* setup;
      const answers = { receipt: "O'Connor%_" };
      const expired = yield* submit(answers);
      yield* TestClock.adjust("1 second");
      const receipts: string[] = [];
      for (let i = 0; i < 30; i++) receipts.push(yield* submit(answers));
      yield* submit(answers, "other");
      yield* submit({ receipt: "O'Connor!" });
      yield* forms.mark(yield* submit(answers), { read: true });
      yield* forms.mark(yield* submit(answers), { archived: true });

      const query = { form: "trip", status: "unread", q: " o'connor%_ " } as const;
      const { nextCursor } = yield* forms.inbox(query);
      if (!nextCursor) throw new Error("Expected more than one page");
      const response = yield* forms.exportCsv(query);
      if (!response?.body) throw new Error("Missing CSV");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let csv = "";
      let deleted = false;
      while (true) {
        const chunk = yield* Effect.promise(() => reader.read());
        if (chunk.done) break;
        csv += decoder.decode(chunk.value, { stream: true });
        if (!deleted && csv.includes(answers.receipt)) {
          yield* Effect.promise(() =>
            env.DB.prepare("DELETE FROM forms_submissions WHERE receipt IN (?, ?)")
              .bind(nextCursor, expired)
              .run(),
          );
          deleted = true;
        }
      }
      const rows = csv.trimEnd().split("\r\n").slice(1);
      expect(rows.map((row) => row.split(",")[0])).toEqual(
        receipts
          .sort()
          .reverse()
          .map((receipt) => `"${receipt}"`),
      );
    }),
);
