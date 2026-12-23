import { expect, it } from "@effect/vitest";
import { makeEmail } from "@pakshi/email-runtime";
import type { FormDefinition, FormsConfig, UploadInput } from "@repo/forms-contract";
import { makeTestInbox } from "@repo/test-inbox";
import { env } from "cloudflare:workers";
import { Effect, Exit } from "effect";
import * as TestClock from "effect/testing/TestClock";
import { PDFDocument, PDFName } from "pdf-lib";

import { makeForms } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FORM_FILES: R2Bucket;
    }
  }
}

const photo = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
);
const metadata = {
  filename: "Café (1).png",
  type: "image/png",
  size: photo.length,
} as const;
const input = { revision: 1, question: "photo", ...metadata } satisfies UploadInput;
const definition: FormDefinition = {
  controls: ["file", "checkbox"],
  required: {},
  features: ["conditions"],
  initialQuestions: [
    { id: "photo", label: "Photo", control: "file", accept: ["image/png"], maxBytes: photo.length },
    { id: "bring", label: "Bringing a guest?", control: "checkbox" },
    {
      id: "waiver",
      label: "Waiver",
      control: "file",
      accept: ["application/pdf", "image/png"],
      maxBytes: 8_388_608,
      showWhen: { question: "bring", equals: true },
      required: true,
    },
  ],
};
const options: FormsConfig = { id: "forms", definitions: { trip: definition, other: definition } };

function request(body: BodyInit = photo) {
  return new Request("https://example.org/attachment", { method: "POST", body });
}

const setup = Effect.gen(function* () {
  const inbox = makeTestInbox(env.DB);
  const email = makeEmail(env.DB, inbox);
  const forms = makeForms({
    db: env.DB,
    files: env.FORM_FILES,
    replaySecret: crypto.randomUUID(),
    options: { ...options, notify: "duty" },
    email,
  });
  yield* inbox.initialize();
  yield* email.initialize();
  yield* forms.initialize();
  const upload = Effect.fnUntraced(function* (question = "photo") {
    const result = yield* forms.upload("trip", { ...input, question }, request(), "guest");
    if (result.status !== "uploaded") throw new Error(result.status);
    return result.id;
  });
  return { forms, email, inbox, upload };
});

function submission(id: string, idempotencyKey = "once") {
  return { revision: 1, idempotencyKey, answers: { photo: id } };
}

it.effect("only the claimed receipt and question can download the original file", () =>
  Effect.gen(function* () {
    const { forms, upload } = yield* setup;
    const id = yield* upload();
    expect(yield* forms.download(id, "photo")).toBeNull();
    const result = yield* forms.submit("trip", submission(id), "guest");
    if (result.status !== "accepted") throw new Error(result.status);
    const { receipt } = result;
    expect(yield* forms.open(receipt)).toMatchObject({
      answers: { photo: metadata.filename },
      attachments: { photo: metadata },
    });
    expect((yield* forms.inbox({ q: metadata.filename })).items).toMatchObject([{ receipt }]);
    expect((yield* forms.inbox({ q: id })).items).toEqual([]);
    expect(yield* forms.download(receipt, "waiver")).toBeNull();
    expect(yield* forms.download(crypto.randomUUID(), "photo")).toBeNull();
    const response = yield* forms.download(receipt, "photo");
    if (!response) throw new Error("Missing file");
    expect(response.headers.get("Content-Disposition")).toBe(
      "attachment; filename*=UTF-8''Caf%C3%A9%20%281%29.png",
    );
    expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(yield* Effect.promise(() => response.bytes())).toEqual(photo);
  }),
);

it.effect("CSV searches and exports only the attachment filename", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const upload = yield* forms.upload(
      "trip",
      { ...input, filename: "+Café.png" },
      request(),
      "guest",
    );
    if (upload.status !== "uploaded") throw new Error(upload.status);
    const result = yield* forms.submit("trip", submission(upload.id), "guest");
    if (result.status !== "accepted") throw new Error(result.status);
    const response = yield* forms.exportCsv({ form: "trip", q: "Café" });
    if (!response) throw new Error("Missing CSV");
    expect(yield* Effect.promise(() => response.text())).toBe(
      '"receipt","form","revision","locale","submittedAt","read","archived","answer.bring","answer.photo","answer.waiver"\r\n' +
        `"${result.receipt}","trip",1,,"1970-01-01T00:00:00.000Z",false,false,,"'+Café.png",\r\n`,
    );
  }),
);

it.effect("checks the live question, name, type and size before reading the stream", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const body = request();
    expect(yield* forms.upload("trip", input, body, "")).toEqual({ status: "forbidden" });
    expect(yield* forms.upload("trip", { ...input, revision: 2 }, body, "guest")).toMatchObject({
      status: "changed",
    });
    for (const bad of [
      { ...input, question: "bring" },
      { ...input, question: "removed" },
      { ...input, size: photo.length + 1 },
      { ...input, size: 0 },
      { ...input, filename: "../photo.png" },
      { ...input, filename: "run.html" },
      { ...input, filename: "waiver.pdf", type: "application/pdf" },
    ] satisfies UploadInput[]) {
      expect((yield* forms.upload("trip", bad, body, "guest")).status).toBe("invalid");
    }
    expect(body.bodyUsed).toBe(false);
    expect((yield* forms.upload("trip", input, body, "guest")).status).toBe("uploaded");
  }),
);

it.effect("rejects malformed, animated, disguised and oversized bodies without storing them", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const animated = Uint8Array.fromBase64(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAACXBIWXMAAAABAAAAAQBPJcTWAAAACGFjVEz/////AAAAAWSX0BAAAAAaZmNUTAAAAAAAAAABAAAAAgAAAAAAAAAAAAEAAQAAR1e1SAAAABBJREFUeJxjZGBgYPnPwAAAAx0BBUQ3wYwAAAAaZmNUTAAAAAEAAAABAAAAAQAAAAAAAAABAAEAAQAAay4+UQAAABBmZEFUAAAAAnicY/z/nwEABQMCAGLqLQwAAAAASUVORK5CYII=",
    );
    for (const bytes of [
      animated,
      photo.slice(0, -1),
      new Uint8Array([...photo, 0]),
      new TextEncoder().encode("<svg/>"),
      Uint8Array.fromBase64("UklGRhoAAABXRUJQVlA4TA4AAAAvfwIAAAcQEf0PRET/Aw=="),
    ]) {
      const report = { ...input, question: "waiver", size: bytes.length };
      expect((yield* forms.upload("trip", report, request(bytes), "guest")).status).toBe("invalid");
    }
    for (const size of [photo.length - 1, photo.length + 1]) {
      expect(
        (yield* forms.upload("trip", { ...input, question: "waiver", size }, request(), "guest"))
          .status,
      ).toBe("invalid");
    }
    expect((yield* Effect.promise(() => env.FORM_FILES.list())).objects).toEqual([]);
  }),
);

it.effect("permits a PDF page but rejects scripts, missing trailers and fabricated PDFs", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const document = yield* Effect.promise(() => PDFDocument.create());
    const page = document.addPage();
    const action = PDFName.of("OpenAction");
    const destination = document.context.obj([page.ref, "Fit"]);
    document.catalog.set(action, destination);
    const normal = yield* Effect.promise(() => document.save());
    const goTo = document.context.obj({ S: "GoTo", D: destination });
    document.catalog.set(action, document.context.register(goTo));
    const local = yield* Effect.promise(() => document.save());
    document.catalog.set(action, document.context.obj({ S: "URI", URI: "external" }));
    const remote = yield* Effect.promise(() => document.save());
    document.catalog.delete(action);
    document.addJavaScript("test", "app.alert('Hello')");
    const script = yield* Effect.promise(() => document.save());
    const send = (bytes: Uint8Array) =>
      forms.upload(
        "trip",
        {
          ...input,
          question: "waiver",
          size: bytes.length,
          type: "application/pdf",
          filename: "form.pdf",
        },
        request(bytes),
        "guest",
      );
    expect((yield* send(normal)).status).toBe("uploaded");
    expect((yield* send(local)).status).toBe("uploaded");
    for (const bytes of [
      remote,
      script,
      normal.slice(0, -6),
      new Uint8Array([...normal, 1]),
      new TextEncoder().encode("%PDF-1.7\nxref\nstartxref\n9\n%%EOF"),
    ]) {
      expect((yield* send(bytes)).status).toBe("invalid");
    }
  }),
);

it.effect(
  "a hidden, misplaced or foreign file never spends a valid upload or queues a message",
  () =>
    Effect.gen(function* () {
      const { forms, upload, email, inbox } = yield* setup;
      const photo = yield* upload();
      const waiver = yield* upload("waiver");
      const attempt = submission(photo);
      const submit = (answers: Record<string, string | boolean>) =>
        forms.submit("trip", { ...attempt, answers }, "guest");
      expect(yield* forms.submit("other", attempt, "guest")).toMatchObject({ status: "invalid" });
      expect(yield* forms.submit("trip", attempt, "someone")).toMatchObject({ status: "invalid" });
      expect(yield* submit({ photo, waiver })).toEqual({
        status: "invalid",
        errors: { waiver: "hidden" },
      });
      expect(yield* submit({ photo, bring: true, waiver: photo })).toEqual({
        status: "invalid",
        errors: { waiver: "file" },
      });
      expect(yield* forms.list()).toEqual([]);
      yield* email.drain();
      expect(yield* inbox.list()).toEqual([]);
      const accepted = yield* submit({ photo, bring: true, waiver });
      if (accepted.status !== "accepted") throw new Error(accepted.status);
      expect((yield* forms.open(accepted.receipt))?.attachments).toEqual({
        photo: metadata,
        waiver: metadata,
      });
    }),
);

it.effect("competing keys can claim a file once and enqueue only the winning receipt", () =>
  Effect.gen(function* () {
    const { forms, upload, email, inbox } = yield* setup;
    const id = yield* upload();
    const attempts = ["first", "second"].map((key) =>
      forms.submit("trip", submission(id, key), "guest"),
    );
    const results = yield* Effect.all(attempts, { concurrency: 2 });
    const accepted = results.find((result) => result.status === "accepted");
    if (!accepted) throw new Error("No winner");
    expect(results).toContainEqual({ status: "invalid", errors: { photo: "file" } });
    expect(yield* forms.list()).toMatchObject([{ receipt: accepted.receipt }]);
    yield* email.drain();
    expect(yield* inbox.list()).toMatchObject([{ receipt: accepted.receipt }]);
  }),
);

it.effect(
  "replays the original key after expiry and publication without reopening file claims",
  () =>
    Effect.gen(function* () {
      const { forms, upload } = yield* setup;
      const id = yield* upload();
      const abandoned = yield* upload();
      const submit = forms.submit("trip", submission(id), "guest");
      const [first, retry] = yield* Effect.all([submit, submit], { concurrency: 2 });
      if (first.status !== "accepted") throw new Error(first.status);
      expect(retry).toEqual(first);
      yield* Effect.promise(() => env.DB.prepare("UPDATE forms_uploads SET expires_at = 0").run());
      expect(yield* forms.submit("trip", submission(abandoned, "late"), "guest")).toEqual({
        status: "invalid",
        errors: { photo: "file" },
      });
      expect(yield* forms.sweep()).toBe(1);
      expect(yield* forms.sweep()).toBe(0);
      expect(
        (yield* Effect.promise(() => env.FORM_FILES.list())).objects.map((object) => object.key),
      ).toEqual(["forms/" + id]);
      yield* forms.publish("trip", { version: 1 });
      expect(yield* forms.sweep()).toBe(0);
      expect(yield* submit).toEqual(first);
      expect(yield* forms.submit("trip", submission(id), "stranger")).toEqual({
        status: "forbidden",
      });
      expect(yield* forms.submit("trip", submission(abandoned), "guest")).toEqual({
        status: "conflict",
      });
      const response = yield* forms.download(first.receipt, "photo");
      if (!response) throw new Error("Claimed attachment expired");
      expect(yield* Effect.promise(() => response.bytes())).toEqual(photo);
    }),
);

it.effect("publication makes an unclaimed upload unusable on the next revision", () =>
  Effect.gen(function* () {
    const { forms, upload } = yield* setup;
    const id = yield* upload();
    yield* forms.publish("trip", { version: 1 });
    expect(yield* forms.submit("trip", { ...submission(id), revision: 2 }, "guest")).toEqual({
      status: "invalid",
      errors: { photo: "file" },
    });
    expect(yield* forms.sweep()).toBe(1);
    expect(yield* Effect.promise(() => env.FORM_FILES.head("forms/" + id))).toBeNull();
  }),
);

it.effect(
  "a guest can replace eight files concurrently after publication despite a cleanup backlog",
  () =>
    Effect.gen(function* () {
      const { forms, upload } = yield* setup;
      const receipts = [];
      for (let i = 0; i < 34; i++) {
        const saved = yield* forms.submit("trip", submission(yield* upload(), String(i)), "guest");
        if (saved.status !== "accepted") throw new Error(saved.status);
        receipts.push(saved.receipt);
      }
      for (let i = 0; i < 8; i++) yield* upload();
      expect(yield* forms.upload("trip", input, request(), "guest")).toEqual({ status: "limited" });
      for (const receipt of receipts) yield* forms.remove(receipt);
      yield* forms.publish("trip", { version: 1 });
      const replacements = yield* Effect.forEach(
        Array.from({ length: 8 }, () => request()),
        (body) => forms.upload("trip", { ...input, revision: 2 }, body, "guest"),
        { concurrency: 8 },
      );
      expect(replacements.filter((result) => result.status === "uploaded")).toHaveLength(8);
    }),
);

it.effect("a failed outbox write leaves the same key and file available for retry", () =>
  Effect.gen(function* () {
    const inbox = makeTestInbox(env.DB);
    const email = makeEmail(env.DB, inbox);
    const forms = makeForms({
      db: env.DB,
      options: { ...options, notify: "duty" },
      files: env.FORM_FILES,
      email,
    });
    yield* forms.initialize();
    const result = yield* forms.upload("trip", input, request(), "guest");
    if (result.status !== "uploaded") throw new Error(result.status);
    const submit = forms.submit("trip", submission(result.id), "guest");
    expect(Exit.isFailure(yield* Effect.exit(submit))).toBe(true);
    expect(yield* forms.list()).toEqual([]);
    yield* email.initialize();
    expect((yield* submit).status).toBe("accepted");
  }),
);

it.effect("concurrent uploads reserve guest capacity before reading and release it on claim", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const bodies = Array.from({ length: 9 }, () => request());
    const results = yield* Effect.forEach(
      bodies,
      (body) => forms.upload("trip", input, body, "guest"),
      { concurrency: 9 },
    );
    expect(results.filter((result) => result.status === "limited")).toHaveLength(1);
    const spare = bodies.find((body) => !body.bodyUsed);
    const first = results.find((result) => result.status === "uploaded");
    if (!spare || !first) throw new Error("Expected an upload and one unread request");
    expect((yield* forms.upload("trip", input, request(), "another")).status).toBe("uploaded");
    yield* forms.submit("trip", submission(first.id), "guest");
    expect((yield* forms.upload("trip", input, spare, "guest")).status).toBe("uploaded");
  }),
);

it.effect("reserves outstanding bytes across forms for each guest and the whole environment", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const reserve = (owners: string[]) =>
      Effect.promise(() =>
        env.DB.prepare(`INSERT INTO forms_uploads
        (id, form, revision, question, owner, filename, type, size, expires_at, status)
        SELECT lower(hex(randomblob(16))), 'other', 1, 'waiver', value, 'form.pdf', 'application/pdf',
          8388608, (unixepoch() + 600) * 1000, 'receiving' FROM json_each(?)`)
          .bind(JSON.stringify(owners))
          .run(),
      );
    const body = request();
    yield* reserve(["guest", "guest", "guest"]);
    yield* forms.publish("trip", { version: 1 });
    const current = { ...input, revision: 2 };
    expect(yield* forms.upload("trip", current, body, "guest")).toEqual({ status: "limited" });
    yield* reserve(Array.from({ length: 29 }, () => crypto.randomUUID()));
    expect(yield* forms.upload("trip", current, body, "new")).toEqual({ status: "limited" });
    expect(body.bodyUsed).toBe(false);
    yield* forms.publish("other", { version: 1 });
    expect((yield* forms.upload("trip", current, body, "guest")).status).toBe("uploaded");
  }),
);

function duringWrite(
  action: (id: string) => Promise<void>,
  remove: R2Bucket["delete"] = (keys) => env.FORM_FILES.delete(keys),
) {
  return makeForms({
    db: env.DB,
    options,
    files: {
      get: (key) => env.FORM_FILES.get(key),
      delete: remove,
      async put(key, value) {
        const stored = await env.FORM_FILES.put(key, value, {});
        await action(key.slice("forms/".length));
        return stored;
      },
    },
  });
}

it.effect(
  "a sweep during an R2 write preserves the pending object and cannot expose it early",
  () =>
    Effect.gen(function* () {
      const { forms, upload } = yield* setup;
      const stale = yield* upload();
      yield* Effect.promise(() =>
        env.DB.prepare("UPDATE forms_uploads SET expires_at=0 WHERE id=?").bind(stale).run(),
      );
      const run = Effect.runPromiseWith(yield* Effect.context());
      const writer = duringWrite(async (id) => {
        await run(forms.sweep());
        expect(await run(forms.submit("trip", submission(id), "guest"))).toEqual({
          status: "invalid",
          errors: { photo: "file" },
        });
      });
      const result = yield* writer.upload("trip", input, request(), "guest");
      if (result.status !== "uploaded") throw new Error(result.status);
      const saved = yield* forms.submit("trip", submission(result.id), "guest");
      if (saved.status !== "accepted") throw new Error(saved.status);
      const response = yield* forms.download(saved.receipt, "photo");
      if (!response) throw new Error("New attachment disappeared");
      expect(yield* Effect.promise(() => response.bytes())).toEqual(photo);
      expect(yield* Effect.promise(() => env.FORM_FILES.head("forms/" + stale))).toBeNull();
    }),
);

it.effect("a publish during the R2 write returns changed and leaves no stale object", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const run = Effect.runPromiseWith(yield* Effect.context());
    const writer = duringWrite(async (id) => {
      await run(forms.publish("trip", { version: 1 }));
      await run(forms.sweep());
      expect(await env.FORM_FILES.head("forms/" + id)).not.toBeNull();
    });
    expect(yield* writer.upload("trip", input, request(), "guest")).toMatchObject({
      status: "changed",
      form: { revision: 2 },
    });
    expect((yield* Effect.promise(() => env.FORM_FILES.list())).objects).toEqual([]);
  }),
);

it.effect("a failed delete after publication during a write can be swept immediately", () =>
  Effect.gen(function* () {
    const { forms } = yield* setup;
    const run = Effect.runPromiseWith(yield* Effect.context());
    const writer = duringWrite(
      async () => {
        await run(forms.publish("trip", { version: 1 }));
      },
      async () => {
        throw new Error("Temporarily unavailable");
      },
    );
    const upload = writer.upload("trip", input, request(), "guest");
    expect(Exit.isFailure(yield* Effect.exit(upload))).toBe(true);
    expect(yield* forms.sweep()).toBe(1);
    expect((yield* Effect.promise(() => env.FORM_FILES.list())).objects).toEqual([]);
  }),
);

it.effect("a failed R2 delete stays eligible for cleanup and cannot be claimed", () =>
  Effect.gen(function* () {
    const { forms, upload } = yield* setup;
    const id = yield* upload();
    yield* Effect.promise(() => env.DB.prepare("UPDATE forms_uploads SET expires_at = 0").run());
    const failing = makeForms({
      db: env.DB,
      options,
      files: {
        get: (key) => env.FORM_FILES.get(key),
        put: (key, value) => env.FORM_FILES.put(key, value, {}),
        async delete() {
          throw new Error("Temporarily unavailable");
        },
      },
    });
    expect(Exit.isFailure(yield* Effect.exit(failing.sweep()))).toBe(true);
    expect(yield* forms.submit("trip", submission(id), "guest")).toEqual({
      status: "invalid",
      errors: { photo: "file" },
    });
    expect(yield* forms.sweep()).toBe(1);
    expect((yield* Effect.promise(() => env.FORM_FILES.list())).objects).toEqual([]);
  }),
);

it.effect("expiry revokes downloads and cancels pending mail before the R2 sweep", () =>
  Effect.gen(function* () {
    const { forms, upload, email, inbox } = yield* setup;
    const id = yield* upload();
    const submit = forms.submit("trip", submission(id), "guest");
    const saved = yield* submit;
    if (saved.status !== "accepted") throw new Error(saved.status);
    yield* forms.setRetention("trip", 30, null);
    yield* TestClock.adjust("30 days");
    expect(yield* forms.expire()).toBe(1);
    expect(yield* forms.download(saved.receipt, "photo")).toBeNull();
    expect(yield* forms.submit("trip", submission(id, "another"), "guest")).toEqual({
      status: "invalid",
      errors: { photo: "file" },
    });
    expect(yield* forms.sweep()).toBe(1);
    expect((yield* Effect.promise(() => env.FORM_FILES.list())).objects).toEqual([]);
    expect(yield* submit).toEqual(saved);
    expect(yield* email.status(saved.receipt)).toBeNull();
    yield* email.drain();
    expect(yield* inbox.list()).toEqual([]);
  }),
);
