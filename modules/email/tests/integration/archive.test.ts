import { Database } from "@repo/module/runtime";
import { isolatedBucket } from "@repo/testing/bucket";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { Email } from "../../src/index.ts";
import { asEditor, openSite } from "../site.ts";

const to = "asha@home.example";
const day = 86_400_000;

it("keeps exactly the wording submitted to the provider without copying the attachment", async () => {
  const bucket = isolatedBucket(env.FILES);
  const clock = { now: Date.UTC(2027, 0, 4) };
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    clock,
    bucket,
    binding: {
      send: async (message) => {
        sent.push(message);
      },
    },
  });
  const file = { name: "INV-1.pdf", type: "application/pdf", key: "invoices/1" };
  await bucket.put(file.key, "%PDF");
  await site.during(
    Email.use(({ send }) =>
      send({
        to,
        subject: "Réservation & reçu",
        parts: [{ text: "Places < 5" }],
        secret: false,
        language: "fr",
        attachments: [file],
      }),
    ),
  );
  await site.deliverAll();
  const [message] = sent;
  assert.isDefined(message);
  expect(message.attachments).toHaveLength(1);
  const [object] = (await bucket.list({ prefix: "email/" })).objects;
  assert.isDefined(object);
  const stored = await bucket.get(object.key);
  assert.isNotNull(stored);
  const body = stored.body.pipeThrough(new DecompressionStream("gzip"));
  expect(await new Response(body).json()).toEqual({
    subject: message.subject,
    html: message.html,
    text: message.text,
  });
  expect(await site.rows("SELECT * FROM email_copies")).toMatchObject([
    {
      state: "available",
      captured_at: clock.now,
      expires_at: clock.now + 31 * day,
      key: object.key,
      bytes: object.size,
    },
  ]);
  const history = await site.asStaff("email.history", {}, asEditor);
  expect(JSON.stringify(history)).not.toMatch(/asha|Réservation|email\//u);
});

it("never repeats an accepted delivery when the bucket loses the upload response", async () => {
  const files = isolatedBucket(env.FILES);
  const bucket = new Proxy(files, {
    get(real, name) {
      if (name === "put")
        return async (key: string, bytes: ArrayBuffer) => {
          await real.put(key, bytes);
          throw new Error("No upload response");
        };
      return Reflect.get(real, name);
    },
  });
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    bucket,
    binding: {
      send: async (message) => {
        sent.push(message);
        return { messageId: "receipt" };
      },
    },
  });
  await site.send({ to });
  const [job] = site.queue;
  assert.isDefined(job);
  await site.deliverAll();
  await site.deliver(job);
  expect(sent.map((message) => message.to)).toEqual([to]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "accepted", attempts: 1 },
  ]);
  expect(await site.problems()).toEqual([]);
  expect(await site.rows("SELECT state FROM email_copies")).toEqual([{ state: "failed" }]);
  await site.runJob("email.tidy", {});
  expect((await files.list()).objects).toEqual([]);
});

it("records omissions without storing codes, invitations or links that can grant access", async () => {
  const bucket = isolatedBucket(env.FILES);
  const site = await openSite({ bucket });
  await site.send({ to, secret: true, text: "Code 123456" });
  await site.send({ to, subject: "Open https://shop.example/orders/private" });
  await site.send({
    to,
    parts: [{ button: { label: "Pay", url: "https://pay.example/private" } }],
  });
  await site.send({ to, text: "Visit HTTPS://site.example/letters/private" });
  await site.during(
    Email.use(({ send }) =>
      send({
        to,
        template: "accounts.invited",
        subject: "Join",
        parts: [{ text: "Welcome" }],
        secret: false,
        language: "en",
      }),
    ),
  );
  expect(await site.emails()).toHaveLength(5);
  expect((await bucket.list()).objects).toEqual([]);
  expect(
    await site.rows(
      "SELECT omission, count(*) AS n FROM email_copies GROUP BY omission ORDER BY omission",
    ),
  ).toEqual([
    { omission: "links", n: 3 },
    { omission: "sensitive", n: 2 },
  ]);
  expect(JSON.stringify(await site.rows("SELECT * FROM email_recipients"))).not.toContain(to);
});

it("keeps distinct attempts and expires each copy at its own deadline on a quiet site", async () => {
  const clock = { now: Date.UTC(2027, 0, 4) };
  const bucket = isolatedBucket(env.FILES);
  let busy = true;
  const site = await openSite({
    clock,
    bucket,
    binding: {
      send: async () => {
        if (busy) throw Object.assign(new Error("Busy"), { code: "E_RATE_LIMIT_EXCEEDED" });
      },
    },
  });
  await site.send({ to });
  await site.deliverAll();
  await site.retainFor(1);
  busy = false;
  clock.now += 20_000;
  await site.deliverAll();
  const keys = async () => (await bucket.list()).objects.map(({ key }) => key);
  const both = await keys();
  expect(both).toHaveLength(2);
  clock.now += day - 20_000;
  await site.runJob("email.tidy", {});
  expect(await keys()).toHaveLength(1);
  clock.now += 20_000;
  await site.runJob("email.tidy", {});
  expect(await keys()).toEqual([]);
  expect(await site.rows("SELECT * FROM email_recipients")).toEqual([]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "accepted", attempts: 2 },
  ]);
});

it("can keep a copy beyond history and forget it when the site opts out", async () => {
  const clock = { now: Date.UTC(2027, 0, 4) };
  const bucket = isolatedBucket(env.FILES);
  const site = await openSite({ clock, bucket });
  await site.retainFor(60);
  await site.send({ to });
  await site.deliverAll();
  clock.now += 32 * day;
  await site.runJob("email.tidy", {});
  expect(await site.asStaff("email.history", {}, asEditor)).toEqual([]);
  expect((await bucket.list()).objects).toHaveLength(1);
  await site.retainFor(0);
  expect(await site.rows("SELECT * FROM email_copies")).toEqual([]);
  await site.send({ to });
  await site.retainFor(31);
  expect(await site.emails()).toHaveLength(2);
  expect((await bucket.list()).objects).toHaveLength(1);
  await site.runJob("email.tidy", {});
  expect((await bucket.list()).objects).toEqual([]);
});

it("recovers a put left unfinished in SQLite and retries deletion after history has expired", async () => {
  const clock = { now: Date.UTC(2027, 0, 4) };
  const files = isolatedBucket(env.FILES);
  let unavailable = true;
  const bucket = new Proxy(files, {
    get(real, name) {
      if (name === "list" || (unavailable && name === "delete"))
        return async () => {
          throw new Error("Offline");
        };
      return Reflect.get(real, name);
    },
  });
  const site = await openSite({ clock, bucket });
  await site.rows(`CREATE TRIGGER interrupt BEFORE UPDATE ON email_copies WHEN NEW.state = 'available'
    BEGIN SELECT RAISE(ABORT, 'Interrupted'); END`);
  await site.send({ to });
  await site.deliverAll();
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([{ state: "captured" }]);
  expect((await files.list()).objects).toHaveLength(1);
  clock.now += day;
  await expect(site.runJob("email.tidy", {})).rejects.toThrow(/Offline/u);
  expect(await site.rows("SELECT state FROM email_copies")).toEqual([{ state: "failed" }]);
  clock.now += 31 * day;
  await expect(site.runJob("email.tidy", {})).rejects.toThrow(/Offline/u);
  expect(await site.rows("SELECT * FROM email_copies")).toEqual([]);
  unavailable = false;
  await site.runJob("email.tidy", {});
  expect((await files.list()).objects).toEqual([]);
});

it("revokes a copy during upload and finds a late object after its deletion was acknowledged", async () => {
  const files = isolatedBucket(env.FILES);
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const bucket = new Proxy(files, {
    get(real, name) {
      if (name === "put")
        return async (key: string, bytes: ArrayBuffer) => {
          started.resolve();
          await resume.promise;
          return real.put(key, bytes);
        };
      return Reflect.get(real, name);
    },
  });
  const site = await openSite({ bucket });
  const source = { collection: "bookings", id: "booking", field: null };
  await site.during(
    Email.use(({ send }) =>
      send({
        to,
        source,
        subject: "Booking",
        parts: [{ text: "See you soon" }],
        secret: false,
        language: "en",
      }),
    ),
  );
  const delivery = site.deliverAll();
  await started.promise;
  try {
    await site.during(
      Effect.gen(function* () {
        const { batch, sql } = yield* Database;
        const email = yield* Email;
        yield* batch(email.forgetSources(source.collection, sql`SELECT ${source.id}`));
      }),
    );
    await site.runJob("email.tidy", {});
  } finally {
    resume.resolve();
  }
  await delivery;
  expect(await site.rows("SELECT * FROM email_copies")).toEqual([]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([{ state: "captured" }]);
  await site.runJob("email.tidy", {});
  expect((await files.list()).objects).toEqual([]);
});

it("keeps the provider outcome even when SQLite refuses the archive entry", async () => {
  const bucket = isolatedBucket(env.FILES);
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    bucket,
    binding: {
      send: async (message) => {
        sent.push(message);
        if (message.to === to) throw new Error("Lost provider reply");
      },
    },
  });
  await site.rows(`CREATE TRIGGER unavailable BEFORE INSERT ON email_copies
    BEGIN SELECT RAISE(ABORT, 'Unavailable'); END`);
  await site.send({ to });
  await site.send({ to: "jo@home.example" });
  const jobs = [...site.queue];
  await site.deliverAll();
  for (const job of jobs) await site.deliver(job);
  expect(sent).toHaveLength(2);
  expect(sent.map((message) => message.to)).toEqual(
    expect.arrayContaining([to, "jo@home.example"]),
  );
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "accepted", attempts: 1 },
    { state: "uncertain", attempts: 1 },
  ]);
  expect((await bucket.list()).objects).toEqual([]);
});
