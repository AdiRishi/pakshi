import { readerOf } from "@repo/definition/texts";
import { day } from "@repo/definition/time";
import { Database } from "@repo/module/runtime";
import { isolatedBucket } from "@repo/testing/bucket";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { Email } from "../../src/index.ts";
import { asEditor, openSite, parcel } from "../site.ts";

const to = "asha@home.example";

async function readCopy(bucket: R2Bucket, key: string) {
  const stored = await bucket.get(key);
  assert.isNotNull(stored);
  const body = stored.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(body).json<{ subject: string; html: string; text: string }>();
}

it("keeps exactly the wording submitted to the provider without copying the attachment", async () => {
  const bucket = isolatedBucket(env.FILES);
  const clock = { now: Date.UTC(2027, 2, 27, 12) };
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
  expect(await readCopy(bucket, object.key)).toEqual({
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
  const [one] = history;
  assert.isDefined(one);
  expect(await site.asStaff("email.copy", { delivery: one.id }, asEditor)).toEqual({
    state: "available",
    expiresAt: Date.UTC(2027, 3, 27, 12),
    omitted: false,
    message: { subject: message.subject, html: message.html, text: message.text },
  });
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

it("keeps the original custom wording and brand without links in the preview, HTML or text", async () => {
  const bucket = isolatedBucket(env.FILES);
  const site = await openSite({ bucket });
  const template = {
    ...parcel,
    id: "delivery.parcel" as const,
    write: ({ number }: { number: string }) => ({
      values: { number },
      instead: { opening: "Collect at https://site.example/private-map?x=1&y=2 after noon." },
      url: "https://track.example/private-tracking",
      parts: [{ picture: { alt: "North entrance", url: "https://images.example/private-photo" } }],
    }),
  };
  await site.during(
    Email.use(({ tell }) =>
      tell(template, { number: "17" }, { to, reader: readerOf("en", {}), secret: false }),
    ),
  );
  await site.publishMessages({}, "New school");
  const [message] = await site.emails();
  assert.isDefined(message);
  expect(message.text).toContain("private-map?x=1&y=2");
  expect(message.html).toContain("private-tracking");
  expect(message.html).toContain("private-photo");

  const [object] = (await bucket.list()).objects;
  assert.isDefined(object);
  const copy = await readCopy(bucket, object.key);
  expect(copy.subject).toBe("Order 17 is on its way");
  expect(copy.html).toContain("Tom &amp; Asha");
  expect(copy.text).toContain("Tom & Asha");
  for (const version of [copy.html, copy.text]) {
    expect(version).toContain("Collect at [link omitted] after noon.");
    expect(version).toContain("See where it is [link omitted]");
    expect(version).toContain("North entrance [picture omitted]");
  }
  expect(JSON.stringify(copy)).not.toContain("private-");
  expect(await site.rows("SELECT state, omission FROM email_copies")).toEqual([
    { state: "available", omission: "links" },
  ]);
});

it("keeps only metadata for secrets, codes, invitations and ambiguous links", async () => {
  const bucket = isolatedBucket(env.FILES);
  const site = await openSite({ bucket });
  await site.send({ to, secret: true, text: "Code 123456" });
  await site.send({ to, subject: "Open https://shop.example/orders/private" });
  await site.send({
    to,
    parts: [
      { button: { label: "https://pay.example/private", url: "https://pay.example/private" } },
    ],
  });
  await site.send({ to, text: "Visit HTTPS://site.example/letters/private" });
  for (const letter of [
    { template: "accounts.invited", parts: [{ text: "Welcome" }] },
    { template: "staff.invited", parts: [{ text: "Welcome" }] },
    { parts: [{ code: "123456" }] },
  ]) {
    await site.during(
      Email.use(({ send }) =>
        send({ to, subject: "Join", secret: false, language: "en", ...letter }),
      ),
    );
  }
  const messages = await site.emails();
  expect(messages).toHaveLength(7);
  for (const { id } of messages)
    expect(await site.asStaff("email.copy", { delivery: id }, asEditor)).toEqual({
      state: "sensitive",
    });
  expect((await bucket.list()).objects).toEqual([]);
  expect(
    await site.rows(
      "SELECT omission, count(*) AS n FROM email_copies GROUP BY omission ORDER BY omission",
    ),
  ).toEqual([
    { omission: "links", n: 3 },
    { omission: "sensitive", n: 4 },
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
  const [one] = await site.asStaff("email.history", {}, asEditor);
  assert.isDefined(one);
  const copy = () => site.asStaff("email.copy", { delivery: one.id }, asEditor);
  const keys = async () => (await bucket.list()).objects.map(({ key }) => key);
  const both = await keys();
  expect(both).toHaveLength(2);
  clock.now += day - 20_000;
  await site.runJob("email.tidy", {});
  expect(await keys()).toHaveLength(1);
  expect(await copy()).toMatchObject({ state: "available", expiresAt: clock.now + 20_000 });
  clock.now += 20_000;
  expect(await copy()).toEqual({ state: "expired" });
  await site.runJob("email.tidy", {});
  expect(await keys()).toEqual([]);
  expect(await site.rows("SELECT * FROM email_recipients")).toEqual([]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "accepted", attempts: 2 },
  ]);
});

/** A day after the email failed, its only copy has expired and the nightly cleanup has run. */
async function failedYesterday(
  error: Error = Object.assign(new Error("No."), { code: "E_RECIPIENT_SUPPRESSED" }),
) {
  const clock = { now: Date.UTC(2027, 0, 4) };
  const bucket = isolatedBucket(env.FILES);
  let fails = true;
  const site = await openSite({
    clock,
    bucket,
    binding: {
      send: async () => {
        if (fails) throw error;
      },
    },
  });
  await site.retainFor(1);
  await site.send({ to, text: "Your seat is 4." });
  await site.deliverAll();
  const [delivery] = await site.asStaff("email.history", {}, asEditor);
  const [problem] = await site.problems();
  assert.isDefined(delivery);
  assert.isDefined(problem?.failedJobs);
  const { ids } = problem.failedJobs;
  const copies = async () => (await bucket.list({ prefix: "email/" })).objects.length;
  expect(await copies()).toBe(1);
  clock.now += day;
  await site.runJob("email.tidy", {});
  expect(await copies()).toBe(0);
  return {
    clock,
    site,
    copies,
    retry: async () => {
      fails = false;
      clock.now += day;
      await site.runAgain(ids);
      await site.deliverAll();
      expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
        { state: "accepted", attempts: 2 },
      ]);
    },
    dismiss: () => site.dismiss(ids),
    copy: () => site.asStaff("email.copy", { delivery: delivery.id }, asEditor),
    recipients: () => site.rows("SELECT * FROM email_recipients"),
  };
}

it("shows the copy of a late retry after the failed attempt's copy has expired", async () => {
  const { clock, site, retry, copy, copies, recipients } = await failedYesterday();
  await retry();
  expect(await copy()).toMatchObject({
    state: "available",
    expiresAt: clock.now + day,
    message: { text: expect.stringContaining("Your seat is 4.") },
  });
  clock.now += day;
  await site.runJob("email.tidy", {});
  expect(await copies()).toBe(0);
  expect(await recipients()).toEqual([]);
});

it("keeps no copy of a late retry to an address that was erased after the failure", async () => {
  const { site, retry, copy, copies, recipients } = await failedYesterday();
  await site.during(
    Effect.gen(function* () {
      const { batch, sql } = yield* Database;
      yield* batch((yield* Email).forgetRecipients(sql`SELECT ${to}`));
    }),
  );
  await retry();
  expect(await copy()).toEqual({ state: "unavailable" });
  expect(await copies()).toBe(0);
  expect(await recipients()).toEqual([]);
});

it("forgets the address behind an expired copy once staff dismiss the failure", async () => {
  const { site, dismiss, recipients } = await failedYesterday();
  await dismiss();
  await site.runJob("email.tidy", {});
  expect(await recipients()).toEqual([]);
});

it("forgets the address behind an expired copy when nobody can retry a lost reply", async () => {
  const { recipients } = await failedYesterday(new Error("Lost reply"));
  expect(await recipients()).toEqual([]);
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

it("keeps the fallback button label and removes a booking destination from both copies", async () => {
  const bucket = isolatedBucket(env.FILES);
  const site = await openSite({ bucket });
  await site.publishMessages({
    booking: {
      title: "Booking",
      when: "A student books.",
      revision: 1,
      editable: [],
      example: {},
      defaults: { en: { subject: "Booked", heading: "Confirmed", opening: "Welcome", facts: {} } },
      layout: ["heading", "opening", "button"],
      action: { labels: { en: "View booking" }, exampleUrl: "https://school.example/sample" },
    },
  });
  const actionUrl = "https://school.example/bookings/17";
  await site.ask("email.send_named", {
    to,
    message: "booking",
    once: "17",
    language: "fr",
    values: {},
    actionUrl,
    replyTo: null,
    unsubscribe: null,
  });
  const [sent] = await site.emails();
  expect(sent?.text).toContain("View booking\nhttps://school.example/bookings/17");
  const [object] = (await bucket.list()).objects;
  assert.isDefined(object);
  const copy = await readCopy(bucket, object.key);
  for (const version of [copy.html, copy.text]) {
    expect(version).toContain("View booking [link omitted]");
    expect(version).not.toContain(actionUrl);
  }
});

it("withholds a copy that expires while the bucket is reading it", async () => {
  const files = isolatedBucket(env.FILES);
  const clock = { now: Date.UTC(2027, 0, 4) };
  const bucket = new Proxy(files, {
    get(real, name) {
      if (name === "get")
        return async (key: string) => {
          const object = await real.get(key);
          clock.now += day;
          return object;
        };
      return Reflect.get(real, name);
    },
  });
  const site = await openSite({ clock, bucket });
  await site.retainFor(1);
  await site.send({ to });
  await site.deliverAll();
  const [delivery] = await site.asStaff("email.history", {}, asEditor);
  assert.isDefined(delivery);
  expect(await site.asStaff("email.copy", { delivery: delivery.id }, asEditor)).toEqual({
    state: "expired",
  });
});
