import { jobRetries } from "@repo/definition/hosting";
import type { EmailPurpose, OutgoingEmail } from "@repo/definition/wire";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { Email, type StaffReader } from "../../src/index.ts";
import { asEditor, openSite, parcel as parcelNotice, takeDue } from "../site.ts";

it("sends one reminder across concurrent requests and lets an extension reuse its key", async () => {
  const site = await openSite();
  const reminder = { to: "asha@home.example", once: "reminder:asha" };
  const answers = await Promise.all(Array.from({ length: 10 }, () => site.send(reminder)));
  expect(answers).toEqual(Array.from({ length: 10 }, () => ({ ok: null })));
  await site.send({ ...reminder, subject: "Another text" }, { run: "a later job" });
  await site.send({ ...reminder, subject: "Class reminder" }, { extension: "seats" });
  expect(await site.emails()).toMatchObject([
    { to: reminder.to, subject: "Hello" },
    { to: reminder.to, subject: "Class reminder" },
  ]);
});

it("keeps one communication per staff send across retries and identical wording", async () => {
  const staff = ["ash", "jo"].map((name) => ({
    email: `${name}@school.example`,
    language: null,
    permissions: ["people.read"] as const,
  }));
  const site = await openSite({ staff });
  const letter = { to: { staff: "people.read" } } as const;
  await site.send(letter, { run: "class-1" });
  const first = await site.asStaff("email.history", {}, asEditor);
  const [one, two] = first;
  assert.isDefined(one);
  assert.isDefined(two);
  expect(one.communication).toEqual(expect.any(String));
  expect(two.communication).toBe(one.communication);
  expect(one.id).not.toBe(two.id);
  expect(one.communication).not.toBe(one.id);
  await site.send(letter, { run: "class-1" });
  await site.send(letter, { run: "class-2" });
  await site.deliverAll();
  const history = await site.asStaff("email.history", {}, asEditor);
  expect(history).toHaveLength(4);
  expect(new Set(history.map((row) => row.communication)).size).toBe(2);
  const selected = { communication: one.communication };
  expect(await site.asStaff("email.history", selected, asEditor)).toMatchObject([
    { id: one.id, state: "captured" },
    { id: two.id, state: "captured" },
  ]);
  expect(await site.asStaff("email.summary", selected, asEditor)).toEqual([
    { state: "captured", count: 2 },
  ]);
});

it("finds a refusal behind 100 acceptances queued at the same time", async () => {
  const staff = Array.from({ length: 101 }, (_, i) => ({
    email: `reader${i}@school.example`,
    language: null,
    permissions: ["people.read"] as const,
  }));
  const site = await openSite({
    staff,
    clock: { now: Date.UTC(2027, 0, 4, 9) },
    binding: {
      send: async ({ to }) => {
        if (to === "reader0@school.example")
          throw Object.assign(new Error("Suppressed"), { code: "E_RECIPIENT_SUPPRESSED" });
      },
    },
  });
  await site.send({ to: { staff: "people.read" } });
  await site.deliverAll();
  const page = await site.asStaff("email.history", {}, asEditor);
  expect(page).toHaveLength(100);
  expect(page.every(({ state }) => state === "accepted")).toBe(true);
  const last = page.at(-1);
  assert.isDefined(last);
  const selection = { communication: last.communication };
  const problems = await site.asStaff("email.history", { ...selection, problems: true }, asEditor);
  expect(problems).toMatchObject([{ state: "refused", trouble: "reader" }]);
  const before = { queuedAt: last.queuedAt, sequence: last.sequence };
  expect(await site.asStaff("email.history", { ...selection, before }, asEditor)).toEqual(problems);
  expect(await site.asStaff("email.summary", selection, asEditor)).toEqual([
    { state: "accepted", count: 100 },
    { state: "refused", count: 1 },
  ]);
  expect(await site.asStaff("email.summary", { ...selection, problems: true }, asEditor)).toEqual([
    { state: "refused", count: 1 },
  ]);
});

it("expires quiet history after 31 days without losing active mail or permanent claims", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async (email) => {
        sent.push(email);
      },
    },
  });
  const receipt = { to: "ash@school.example", once: "receipt:4" };
  await site.send(receipt);
  await site.deliverAll();
  const reminder = { to: "jo@school.example" };
  const run = { run: "class-reminder" };
  await site.send(reminder, run);
  await site.send({ to: "mira@school.example" });
  clock.now += 31 * 86_400_000;
  await site.runJob("email.tidy", {});
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "queued" },
    { state: "queued" },
    { state: "accepted" },
  ]);
  clock.now++;
  await site.runJob("email.tidy", {});
  expect(await site.asStaff("email.history", {}, asEditor)).toEqual([]);
  expect(await site.asStaff("email.summary", {}, asEditor)).toEqual([]);
  expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({ state: "unused" });
  await site.send(receipt);
  await site.send(reminder, run);
  await site.deliverAll();
  expect(sent).toHaveLength(3);
  expect(sent.map(({ to }) => to)).toEqual(
    expect.arrayContaining(["ash@school.example", "jo@school.example", "mira@school.example"]),
  );
});

it("counts only the confirmations when a parent books three children", async () => {
  const site = await openSite({
    staff: [{ email: "desk@school.example", language: null, permissions: ["people.read"] }],
  });
  const from = { browser: { guest: "mira", session: null, preview: null, address: "192.0.2.10" } };
  const parent = "mira@home.example";
  for (const child of ["Asha", "Jo", "Ben"]) {
    const subject = `Booking for ${child}`;
    await site.send({ to: parent, subject }, from);
    await site.send({ to: { staff: "people.read" }, subject }, from);
  }
  const delivered = await site.emails();
  for (const recipient of [parent, "desk@school.example"]) {
    expect(delivered.filter(({ to }) => to === recipient).map(({ subject }) => subject)).toEqual([
      "Booking for Asha",
      "Booking for Jo",
      "Booking for Ben",
    ]);
  }
  for (let i = 0; i < 17; i++) expect(await site.send({ to: parent }, from)).toEqual({ ok: null });
  expect(await site.send({ to: parent }, from)).toMatchObject({ refused: { code: "too_many" } });
  await site.send({ to: { staff: "people.read" }, subject: "Waiting list" }, from);
  const inbox = await site.emails();
  expect(inbox.filter(({ to }) => to === parent)).toHaveLength(20);
  expect(inbox).toContainEqual(
    expect.objectContaining({ to: "desk@school.example", subject: "Waiting list" }),
  );
});

it("limits a visitor across addresses without blocking a neighbour or a job", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const site = await openSite({ clock });
  const browser = { guest: "mira", session: null, preview: null, address: "192.0.2.10" };
  const send = (guest: string, to: string) => site.send({ to }, { browser: { ...browser, guest } });
  for (let i = 0; i < 20; i++)
    expect(await send("mira", `reader${i}@home.example`)).toEqual({ ok: null });
  expect(await send("mira", "next@home.example")).toMatchObject({ refused: { code: "too_many" } });
  expect(await send("jon", "jon@home.example")).toEqual({ ok: null });
  expect(await site.send({ to: "news@home.example" }, { run: "newsletter" })).toEqual({ ok: null });
  const inbox = await site.emails();
  expect(inbox).toHaveLength(22);
  const recipients = inbox.map(({ to }) => to);
  expect(recipients).toContain("jon@home.example");
  expect(recipients).toContain("news@home.example");
  expect(recipients).not.toContain("next@home.example");
  clock.now += 600_000;
  await send("mira", "next@home.example");
  expect((await site.emails()).slice(22)).toMatchObject([{ to: "next@home.example" }]);
});

it("keeps the session limit across guest cookie changes and allows mail after 24 hours", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const site = await openSite({ clock });
  const browser = { session: "asha", preview: null, address: "192.0.2.1" };
  const send = (to: string) =>
    site.send({ to }, { browser: { ...browser, guest: crypto.randomUUID() } });
  for (let i = 0; i < 100; i++) {
    expect(await send("asha@home.example")).toEqual({ ok: null });
    clock.now += 12 * 60_000;
  }
  expect(await send("blocked@home.example")).toMatchObject({ refused: { code: "too_many" } });
  clock.now = Date.UTC(2027, 0, 5, 9);
  await send("next@home.example");
  const inbox = await site.emails();
  expect(inbox.filter(({ to }) => to === "asha@home.example")).toHaveLength(100);
  expect(inbox.filter(({ to }) => to !== "asha@home.example")).toMatchObject([
    { to: "next@home.example" },
  ]);
});

it("doesn't repeat the emails of a job that runs again", async () => {
  const site = await openSite();
  const job = async (run: string) => {
    await site.send({ to: "asha@home.example", text: "Your seat is 4." }, { run });
    await site.send({ to: "asha@home.example", text: "Your seat is 5." }, { run });
  };
  await job("payment 1");
  await job("payment 1");
  const seats = [
    { to: "asha@home.example", text: expect.stringContaining("Your seat is 4.") },
    { to: "asha@home.example", text: expect.stringContaining("Your seat is 5.") },
  ];
  expect(await site.emails()).toMatchObject(seats);
  await job("payment 2");
  expect(await site.emails()).toMatchObject([...seats, ...seats]);
});

it("sends an email once when its job runs twice", async () => {
  const site = await openSite();
  await site.send({ to: "asha@home.example" });
  const [message] = site.queue;
  assert.isDefined(message);
  await Promise.all([site.deliver(message), site.deliver(message)]);
  expect(await site.emails()).toMatchObject([{ to: "asha@home.example" }]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "captured", attempts: 1, test: false },
  ]);
});

it("delivers the surviving invoice when another attachment is missing", async () => {
  const site = await openSite();
  const file = { name: "INV-1.pdf", type: "application/pdf", key: crypto.randomUUID() };
  await env.FILES.put(file.key, "%PDF");
  const attachments = [file, { ...file, key: "invoices/gone.pdf" }];
  await site.tell({ to: "asha@home.example", number: "1282", attachments });
  expect(await site.emails()).toMatchObject([
    {
      to: "asha@home.example",
      attachments: [{ name: "INV-1.pdf", type: "application/pdf", content: "JVBERg==" }],
    },
  ]);
});

it("retries a busy provider but waits for staff after a mailbox is suppressed", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  let code: string | undefined = "E_RATE_LIMIT_EXCEEDED";
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async (email) => {
        if (code) throw Object.assign(new Error("asha@home.example"), { code });
        sent.push(email);
        return { messageId: "1" };
      },
    },
  });
  await site.send({ to: "asha@home.example", replyTo: "office@school.example" });
  const history = () => site.asStaff("email.history", {}, asEditor);
  await site.deliverAll();
  expect(await history()).toMatchObject([{ state: "retrying", attempts: 1, trouble: "service" }]);
  code = "E_RECIPIENT_SUPPRESSED";
  clock.now += 20_000;
  await site.deliverAll();
  const [refused] = await site.asStaff("email.history", { problems: true }, asEditor);
  assert.isDefined(refused);
  expect(refused).toMatchObject({ state: "refused", attempts: 2, trouble: "reader" });
  expect(JSON.stringify(refused)).not.toContain("asha@home.example");
  code = undefined;
  clock.now += 86_400_000;
  await site.deliverAll();
  expect(sent).toEqual([]);
  const [problem] = await site.problems();
  expect(problem?.failedJobs?.canRunAgain).toBe(true);
  await site.runAgain(problem?.failedJobs?.ids ?? []);
  await site.deliverAll();
  expect(await history()).toMatchObject([
    {
      id: refused.id,
      communication: refused.communication,
      state: "accepted",
      attempts: 3,
      trouble: null,
    },
  ]);
  expect(await site.asStaff("email.history", { problems: true }, asEditor)).toEqual([]);
  expect(await site.problems()).toEqual([]);
  expect(sent).toMatchObject([
    {
      from: { name: "Tom & Asha's school", email: "hello@school.example" },
      to: "asha@home.example",
      replyTo: "office@school.example",
      subject: "Hello",
    },
  ]);
});

it("sends an old email when staff retry it after a second failure and its history has expired", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  let isSetUp = false;
  const sent: EmailMessageBuilder["to"][] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async ({ to }) => {
        if (!isSetUp)
          throw Object.assign(new Error("No."), { code: "E_SENDER_DOMAIN_NOT_CONFIGURED" });
        sent.push(to);
      },
    },
  });
  const retry = async () => {
    const [problem] = await site.problems();
    await site.runAgain(problem?.failedJobs?.ids ?? []);
    await site.deliverAll();
  };
  await site.send({ to: "asha@home.example" });
  await site.deliverAll();
  clock.now += 20 * 86_400_000;
  await retry();
  clock.now += 12 * 86_400_000;
  await site.runJob("email.tidy", {});
  isSetUp = true;
  await retry();
  expect(sent).toEqual(["asha@home.example"]);
  expect(await site.problems()).toEqual([]);
});

it("sends by itself once Cloudflare has finished setting up the domain", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  let isReady = false;
  const sent: EmailMessageBuilder["to"][] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async ({ to }) => {
        if (!isReady) throw Object.assign(new Error("No."), { code: "E_EMAIL_SENDING_NOT_READY" });
        sent.push(to);
      },
    },
  });
  await site.send({ to: "asha@home.example" });
  await site.deliverAll();
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([{ state: "retrying" }]);
  expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({
    why: "Cloudflare is still setting up email sending for this site.",
  });
  isReady = true;
  clock.now += 20_000;
  await site.deliverAll();
  await site.deliverAll();
  expect(sent).toEqual(["asha@home.example"]);
});

const sendCode = (site: Awaited<ReturnType<typeof openSite>>, to: string, until: number) =>
  site.during(
    Effect.flatMap(Email, ({ send }) =>
      send({
        to,
        secret: { until },
        language: "en",
        subject: "Sign in",
        parts: [{ code: "742915" }],
      }),
    ),
  );

it("counts private site messages as notices and letters, leaving the code allowance for authentication", async () => {
  const sent: EmailPurpose[] = [];
  const site = await openSite({
    binding: {
      send: async (_, { purpose }) => {
        sent.push(purpose);
      },
    },
  });
  const to = "ravi@home.example";
  await site.send({ to, secret: true });
  await site.send({ to, secret: true, unsubscribe: "https://school.example/letters/1" });
  await site.deliverAll();
  expect(sent.toSorted()).toEqual(["letter", "notice"]);
});

it("retries an unavailable host before a code expires and holds a lost provider reply", async () => {
  const clock = { now: Date.UTC(2040, 0, 1, 12) };
  const ready = clock.now + 20_000;
  const started: EmailMessageBuilder["to"][] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async ({ to }) => {
        if (clock.now < ready)
          throw Object.assign(new Error("Unavailable"), { code: "E_MAIL_UNAVAILABLE" });
        started.push(to);
        if (to === "lost@home.example") throw new Error("No reply");
      },
    },
  });
  await sendCode(site, "ravi@home.example", ready + 60_000);
  await sendCode(site, "expired@home.example", ready);
  await site.send({ to: "lost@home.example" });
  await site.deliverAll();
  expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({
    why: expect.stringContaining("host"),
  });
  clock.now = ready;
  await site.deliverAll();
  clock.now += 60_000;
  await site.deliverAll();
  expect(started).toHaveLength(2);
  expect(started).toEqual(expect.arrayContaining(["lost@home.example", "ravi@home.example"]));
  expect(await site.asStaff("email.history", {}, asEditor)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ state: "uncertain", attempts: 2 }),
      expect.objectContaining({ state: "accepted", attempts: 2 }),
      expect.objectContaining({ state: "skipped", attempts: 1 }),
    ]),
  );
});

it("keeps letters until there is room for more, and sends a code meanwhile", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const roomAt = clock.now + 86_400_000;
  const sent: { purpose: EmailPurpose; to: EmailMessageBuilder["to"] }[] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async (email, { purpose }) => {
        if (purpose === "letter" && clock.now < roomAt)
          throw Object.assign(new Error("No."), { code: "E_DAILY_LIMIT_EXCEEDED", roomAt });
        sent.push({ purpose, to: email.to });
      },
    },
  });
  const unsubscribe = "https://school.example/letters/1";
  await site.send({ to: "asha@home.example", unsubscribe });
  await sendCode(site, "ravi@home.example", clock.now + 60_000);
  await site.deliverAll();
  const code = { purpose: "code", to: "ravi@home.example" };
  expect(sent).toEqual([code]);
  clock.now = roomAt - 1;
  await site.deliverAll();
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "accepted", attempts: 1 },
    { state: "retrying", attempts: 1 },
  ]);

  clock.now = roomAt;
  await site.deliverAll();
  expect(sent).toEqual([code, { purpose: "letter", to: "asha@home.example" }]);
  expect(await site.problems()).toEqual([]);
});

it("keeps private subjects and links out of the saved job's readable data", async () => {
  const site = await openSite({ clock: { now: Date.UTC(2027, 0, 4, 9) } });
  await site.send({
    to: "asha@home.example",
    secret: true,
    subject: "Your code is 742915",
    text: "Open https://school.example/sign-in/private-ticket",
  });
  const jobs = await site.during(takeDue);
  expect(jobs).toMatchObject([{ payload: { to: "asha@home.example" } }]);
  expect(JSON.stringify(jobs)).not.toMatch(/Your code is 742915|private-ticket/u);
});

it("skips a sign-in code that expires before the next delivery attempt", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const until = clock.now + 60_000;
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async (email) => {
        if (clock.now < until)
          throw Object.assign(new Error("Busy"), { code: "E_RATE_LIMIT_EXCEEDED" });
        sent.push(email);
      },
    },
  });
  await sendCode(site, "asha@home.example", until);
  const history = () => site.asStaff("email.history", {}, asEditor);
  await site.deliverAll();
  expect(await history()).toMatchObject([{ state: "retrying", attempts: 1 }]);
  clock.now = until;
  await site.deliverAll();
  expect(sent).toEqual([]);
  expect(await history()).toMatchObject([{ state: "skipped", attempts: 1 }]);
  expect(await site.problems()).toMatchObject([{ failedJobs: { canRunAgain: false } }]);
});

it("keeps codes out of staff history and job recovery while the service is busy", async () => {
  let isBusy = true;
  const clock = { now: Date.now() };
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async (email) => {
        if (isBusy) throw Object.assign(new Error("No."), { code: "E_DAILY_LIMIT_EXCEEDED" });
        sent.push(email);
        return { messageId: "1" };
      },
    },
  });
  await sendCode(site, "asha@home.example", clock.now + 60_000);
  await site.deliverAll();
  const problems = await site.problems();
  expect(problems).toMatchObject([{ title: expect.stringContaining("asha@home.example") }]);
  expect(JSON.stringify(problems)).not.toContain("742915");
  const history = await site.asStaff("email.history", {}, asEditor);
  expect(history).toMatchObject([{ state: "retrying", attempts: 1 }]);
  expect(JSON.stringify(history)).not.toMatch(/742915|asha@home/u);

  isBusy = false;
  clock.now += 20_000;
  await site.deliverAll();
  expect(sent).toMatchObject([
    {
      to: "asha@home.example",
      subject: "Sign in",
      text: expect.stringContaining("742915"),
    },
  ]);
  expect(await site.problems()).toEqual([]);
});

it("dismisses private sign-in emails together when the service refused the whole account", async () => {
  const site = await openSite({
    binding: {
      send: async () => {
        throw Object.assign(new Error("Account suspended"), { code: "E_ACCOUNT_SUSPENDED" });
      },
    },
  });
  for (const to of ["asha@home.example", "ben@home.example"])
    await site.send({ to, secret: true, subject: "Sign in with 742 915" });
  await site.deliverAll();
  const problems = await site.problems();
  expect(problems).toMatchObject([{ count: 2, failedJobs: { canRunAgain: false } }]);
  expect(JSON.stringify(problems)).not.toContain("742 915");
  const group = problems[0]?.failedJobs;
  assert.isDefined(group);
  expect(await site.runAgain(group.ids)).toMatchObject({ refused: { code: "not_found" } });
  await site.dismiss(group.ids);
  expect(await site.problems()).toEqual([]);
});

it("lets staff dismiss a secret email that nobody took, and not send it again", async () => {
  const site = await openSite({
    binding: {
      send: async () => {
        throw Object.assign(new Error("No."), { code: "E_RECIPIENT_SUPPRESSED" });
      },
    },
  });
  await site.send({ to: "asha@home.example", secret: true });
  await site.deliverAll();
  const [problem] = await site.problems();
  const { ids = [], canRunAgain } = problem?.failedJobs ?? {};
  expect(canRunAgain).toBe(false);
  expect(await site.runAgain(ids)).toMatchObject({ refused: { code: "not_found" } });
  await site.dismiss(ids);
  expect(await site.problems()).toEqual([]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([{ state: "refused" }]);
});

it("keeps a dismissed exhausted send out of the queue", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  let busy = true;
  const sent: OutgoingEmail[] = [];
  const site = await openSite({
    clock,
    answer: async (request) => {
      if (busy) return Response.json({ ok: { retry: true } });
      const { input } = await request.json<{ input: OutgoingEmail }>();
      sent.push(input);
      return Response.json({ ok: null });
    },
  });
  await site.send({ to: "asha@home.example" });
  for (let attempt = 0; attempt <= jobRetries; attempt++) {
    await site.deliverAll();
    clock.now += 86_400_000;
  }
  const [problem] = await site.problems();
  const history = () => site.asStaff("email.history", {}, asEditor);
  expect(await history()).toMatchObject([{ state: "failed" }]);
  await site.dismiss(problem?.failedJobs?.ids ?? []);
  busy = false;
  await site.deliverAll();
  expect(sent).toEqual([]);
  expect(await site.problems()).toEqual([]);
  expect(await history()).toMatchObject([{ state: "failed" }]);
});

it("retries the selected sender failures without resending a suppressed letter", async () => {
  let isSetUp = false;
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    binding: {
      send: async (email) => {
        const code = email.to === "gone@home.example" ? "E_RECIPIENT_SUPPRESSED" : null;
        if (!isSetUp)
          throw Object.assign(new Error("No."), { code: code ?? "E_SENDER_DOMAIN_NOT_CONFIGURED" });
        sent.push(email);
        return { messageId: "1" };
      },
    },
  });
  const unsubscribe = "https://school.example/letters/1";
  for (const name of ["asha", "ravi", "mira", "gone"])
    await site.send({ to: `${name}@home.example`, unsubscribe });
  await site.deliverAll();

  const problems = await site.problems();
  expect(problems).toHaveLength(2);
  const suppressed = problems.find(({ title }) => title.includes("gone@home.example"));
  const group = problems.find(({ failedJobs }) => failedJobs?.ids.length === 3);
  expect(suppressed?.failedJobs?.ids).toHaveLength(1);
  isSetUp = true;
  await site.runAgain(group?.failedJobs?.ids ?? []);
  await site.deliverAll();
  expect(sent).toHaveLength(3);
  expect(sent.map(({ to }) => to)).toEqual(
    expect.arrayContaining(["asha@home.example", "mira@home.example", "ravi@home.example"]),
  );
  for (const letter of sent) {
    expect(letter.headers).toEqual({
      "List-Unsubscribe": `<${unsubscribe}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  }
  expect(await site.problems()).toMatchObject([
    { failedJobs: { ids: suppressed?.failedJobs?.ids } },
  ]);
});

it("withholds a queued announcement from a colleague who lost permission", async () => {
  const ben: StaffReader = {
    email: "ben@school.example",
    language: null,
    permissions: ["settings.edit"],
  };
  const staff: StaffReader[] = [
    { email: "mira@school.example", language: null, permissions: ["settings.edit"] },
    ben,
  ];
  const site = await openSite({ staff });
  await site.send({ to: { staff: "settings.edit" } });
  staff[1] = { ...ben, permissions: ["people.read"] };
  expect(await site.emails()).toMatchObject([{ to: "mira@school.example" }]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "skipped", attempts: 0 },
    { state: "captured", attempts: 1 },
  ]);
});

it("sends each staff member only their own parcel details and rechecks access before delivery", async () => {
  const staff = ["mira", "ben", "jo"].map((name) => ({
    email: `${name}@school.example`,
    language: null,
    permissions: ["people.read"] as const,
  }));
  const site = await openSite({ staff });
  await site.during(
    Effect.flatMap(Email, ({ tellStaff }) =>
      tellStaff(
        parcelNotice,
        ({ email }) => (email === "mira@school.example" ? { number: "7" } : { number: "8" }),
        { to: "staff", needs: "people.read", secret: false },
      ),
    ),
  );
  staff.pop();
  expect(await site.emails()).toMatchObject([
    { to: "mira@school.example", subject: "Order 7 is on its way" },
    { to: "ben@school.example", subject: "Order 8 is on its way" },
  ]);
});

it("refuses unsafe addresses before queuing an email", async () => {
  const site = await openSite();
  const to = "asha@home.example";
  for (const url of [
    "javascript:alert(1)",
    "/room",
    "https://site.example@elsewhere.example/",
    "data:text/html,hello",
  ]) {
    for (const part of [{ button: { label: "Open", url } }, { picture: { alt: "Door", url } }])
      expect(await site.send({ to, parts: [part] })).toMatchObject({
        refused: { code: "invalid", fields: ["parts.0"] },
      });
  }
  expect(await site.emails()).toEqual([]);
});

it("writes a page with links from plain paragraphs, and trusts no text", async () => {
  const site = await openSite();
  await site.send({
    to: "asha@home.example",
    subject: "Booked by\r\n<b>Ravi</b>",
    text: "Dear <script>alert(1)</script>,\n\nsee https://site.example/b?a=1&c=2.\nBye",
  });
  const [email] = await site.emails();
  expect(email).toMatchObject({
    subject: "Booked by <b>Ravi</b>",
    text: expect.stringContaining("see https://site.example/b?a=1&c=2.\nBye"),
  });
  expect(email?.html).toContain("Dear &lt;script&gt;alert(1)&lt;/script&gt;,");
  const page = email?.html ?? "";
  expect(page).toMatch(/see <a\s+href="https:\/\/site.example\/b\?a=1&amp;c=2"[^>]*>https:/u);
});

it("rejects malformed recipients, address lists and unknown staff permissions", async () => {
  const site = await openSite();
  expect(await site.send({ to: "staff" })).toMatchObject({
    refused: { code: "invalid", fields: ["to"] },
  });
  expect(await site.send({ to: { staff: "payments.read" } })).toMatchObject({
    refused: { code: "invalid", fields: ["to"] },
  });
  expect(await site.send({ to: "asha@home" })).toMatchObject({
    refused: { code: "invalid", fields: ["to"] },
  });
  expect(await site.send({ to: "a@home.example, b@home.example" })).toMatchObject({
    refused: { code: "invalid", fields: ["to"] },
  });
  expect(await site.emails()).toEqual([]);
});

it("shows staff which mailbox the site provider refused and delivers to the other", async () => {
  const sent: OutgoingEmail[] = [];
  const site = await openSite({
    answer: async (request) => {
      const { handler, input } = await request.json<{ handler: string; input: OutgoingEmail }>();
      expect(handler).toBe("provider:email.send");
      if (input.to === "gone@home.example")
        return Response.json({ ok: { refused: "There is no such mailbox." } });
      sent.push(input);
      return Response.json({ ok: null });
    },
  });
  await site.send({ to: "asha@home.example" });
  await site.send({ to: "gone@home.example" });
  await site.deliverAll();
  expect(await site.problems()).toMatchObject([
    {
      title: expect.stringContaining("gone@home.example"),
      detail: expect.stringContaining("There is no such mailbox."),
      failedJobs: { canRunAgain: true },
    },
  ]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "refused" },
    { state: "accepted" },
  ]);
  expect(sent).toMatchObject([{ to: "asha@home.example", from: { name: "Tom & Asha's school" } }]);
});

it("lets staff dismiss each refused recipient separately without exposing codes or links", async () => {
  const site = await openSite({
    answer: async (request) => {
      const { input } = await request.json<{ input: OutgoingEmail }>();
      return Response.json({
        ok: { refused: `Rejected for ${input.to}: ${input.subject} ${input.text}` },
      });
    },
  });
  await site.send({
    to: "asha@home.example",
    secret: true,
    subject: "Sign in with 742 915",
    text: "Enter the code on the sign-in page.",
  });
  await site.send({
    to: "ben@home.example",
    secret: true,
    subject: "Your invitation",
    text: "Open https://school.example/invite/private-ticket",
  });
  await site.deliverAll();
  const problems = await site.problems();
  expect(JSON.stringify(problems)).not.toMatch(/742 915|private-ticket/u);
  expect(problems).toHaveLength(2);
  const asha = problems.find(({ title }) => title.includes("asha@home.example"));
  const ben = problems.find(({ title }) => title.includes("ben@home.example"));
  assert.isDefined(asha?.failedJobs);
  expect(asha.failedJobs.canRunAgain).toBe(false);
  expect(ben?.failedJobs?.canRunAgain).toBe(false);

  await site.dismiss(asha.failedJobs.ids);
  expect(await site.problems()).toEqual([ben]);
});

it("retries a custom provider only when it confirms it did not accept the message", async () => {
  let deferred: OutgoingEmail | undefined;
  const clock = { now: Date.now() };
  const sent: OutgoingEmail[] = [];
  const site = await openSite({
    clock,
    answer: async (request) => {
      const { input } = await request.json<{ input: OutgoingEmail }>();
      if (!deferred) {
        deferred = input;
        return Response.json({ ok: { retry: true } });
      }
      sent.push(input);
      return Response.json({ ok: null });
    },
  });
  await site.send({ to: "asha@home.example" });
  await site.deliverAll();
  const [pending] = await site.asStaff("email.history", {}, asEditor);
  expect(pending).toMatchObject({ state: "retrying", attempts: 1 });
  expect(deferred).toMatchObject({ id: pending?.id, to: "asha@home.example" });
  clock.now += 20_000;
  await site.deliverAll();
  expect(sent).toMatchObject([{ id: pending?.id, to: "asha@home.example" }]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "accepted", attempts: 2, trouble: null },
  ]);
});

it("lets staff resolve one uncertain delivery without dismissing the other recipient", async () => {
  const site = await openSite({
    answer: async () => {
      throw new Error("Response lost");
    },
  });
  await site.send({ to: "asha@home.example" });
  await site.send({ to: "ben@home.example" });
  await site.deliverAll();
  const problems = await site.problems();
  const asha = problems.find(({ title }) => title.includes("asha@home.example"));
  assert.isDefined(asha?.failedJobs);
  await site.dismiss(asha.failedJobs.ids);
  expect(await site.problems()).toMatchObject([
    { title: expect.stringContaining("ben@home.example"), failedJobs: { canRunAgain: false } },
  ]);
});

it.each(["lost response", "contradictory response"])(
  "holds a custom provider's accepted message after a %s",
  async (failure) => {
    const sent: OutgoingEmail[] = [];
    const site = await openSite({
      answer: async (request) => {
        const { input } = await request.json<{ input: OutgoingEmail }>();
        sent.push(input);
        if (failure === "lost response") throw new Error("Response lost");
        return Response.json({ ok: { retry: true, refused: "Mailbox unavailable" } });
      },
    });
    await site.send({ to: "asha@home.example" });
    site.queue.push(...site.queue);
    await site.deliverAll();
    expect(sent).toMatchObject([{ to: "asha@home.example" }]);
    expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
      { state: "uncertain", attempts: 1 },
    ]);
    const [problem] = await site.problems();
    expect(problem?.failedJobs?.canRunAgain).toBe(false);
    expect(await site.runAgain(problem?.failedJobs?.ids ?? [])).toMatchObject({
      refused: { code: "not_found" },
    });
  },
);

const parcel = { id: "accounts.parcel", language: "en" };

type Site = Awaited<ReturnType<typeof openSite>>;
/** Changes places of one email in English: what stood there, and what comes in its place. */
const reword = (
  site: Site,
  places: Readonly<Record<string, readonly [from: string | null, to: string]>>,
) =>
  site.asStaff(
    "email.change",
    {
      id: parcel.id,
      texts: {
        en: Object.fromEntries(
          Object.entries(places).map(([place, [from, to]]) => [place, { from, to }]),
        ),
      },
    },
    asEditor,
  );

it("says what staff wrote, with the values that they chose, and Pakshi's own words after that", async () => {
  const site = await openSite();
  const open = () => site.asStaff("email.open", { id: parcel.id }, asEditor);
  expect(await open()).toMatchObject({
    when: "When a parcel leaves.",
    places: ["subject", "heading", "opening", "note", "button"],
    values: [{ name: "number", label: "Number" }],
    languages: [
      { language: "en", texts: {}, pakshis: { subject: "Order {number} is on its way" } },
    ],
  });

  const own = {
    subject: "Parcel {number}, by <b>bike</b>",
    note: "Ring the bell at the blue door.",
  };
  // The same words as Pakshi's follow Pakshi.
  await reword(site, {
    subject: [null, own.subject],
    note: [null, own.note],
    button: [null, "See where it is"],
  });
  await site.tell({ to: "asha@home.example", number: "7" });
  const [sent] = await site.emails();
  expect(sent?.subject).toBe("Parcel 7, by <b>bike</b>");
  expect(sent?.text).toContain(
    "blue door.\n\nSee where it is\nhttps://track.example/7\n\nTotal: £12",
  );
  expect(sent?.html).toContain("<title>Parcel 7, by &lt;b&gt;bike&lt;/b&gt;</title>");
  expect((await open()).languages[0]?.texts).toEqual(own);

  await reword(site, { subject: [own.subject, ""], note: [own.note, ""] });
  await site.tell({ to: "asha@home.example", number: "8" });
  expect((await site.emails()).at(-1)?.subject).toBe("Order 8 is on its way");
});

it("keeps the Australian parcel subject when staff edit and reset the British one", async () => {
  const site = await openSite();
  const shared = "We sent parcel {number}";
  await reword(site, { subject: [null, shared] });
  await site.changeLanguages(["en-GB", "en-AU"]);

  const id = parcel.id;
  const change = (from: string, to: string) =>
    site.asStaff("email.change", { id, texts: { "en-GB": { subject: { from, to } } } }, asEditor);
  const british = "Parcel {number} is with Royal Mail";
  await change(shared, british);
  await site.tell({ language: "en-AU", to: "ada@home.example", number: "7" });
  await site.tell({ language: "en-GB", to: "lee@home.example", number: "8" });
  expect(await site.emails()).toMatchObject([
    { subject: "We sent parcel 7" },
    { subject: "Parcel 8 is with Royal Mail" },
  ]);

  await change(british, "");
  const preview = (language: string) => site.asStaff("email.preview", { id, language }, asEditor);
  expect((await preview("en-GB")).subject).toBe("Order ORD-2027-1001282 is on its way");
  expect((await preview("en-AU")).subject).toBe("We sent parcel ORD-2027-1001282");
  expect(await site.asStaff("email.list", {}, asEditor)).toContainEqual(
    expect.objectContaining({ id, changed: ["en-AU"] }),
  );
});

it("keeps what two people change in different places, and asks about the same one", async () => {
  const site = await openSite();
  const texts = async () =>
    (await site.asStaff("email.open", { id: parcel.id }, asEditor)).languages[0]?.texts;
  // Both have opened the page before anybody saved.
  await reword(site, { subject: [null, "Parcel {number}"] });
  await reword(site, { note: [null, "Ring the bell."] });
  expect(await texts()).toEqual({ subject: "Parcel {number}", note: "Ring the bell." });

  await expect(
    reword(site, { subject: [null, "Off it goes"], heading: [null, "Hello"] }),
  ).rejects.toMatchObject({ code: "condition", problems: [{ path: "texts.en.subject" }] });
  expect(await texts()).toEqual({ subject: "Parcel {number}", note: "Ring the bell." });
  // Now they have seen it, and theirs stays all the same.
  await reword(site, { subject: ["Parcel {number}", "Off it goes"] });
  expect(await texts()).toEqual({ subject: "Off it goes", note: "Ring the bell." });
});

it("refuses words that couldn't be filled in, at their place", async () => {
  const site = await openSite();
  const change = (heading: string, id = parcel.id) =>
    site.ask(
      "email.change",
      { id, texts: { en: { heading: { from: null, to: heading } } } },
      asEditor,
    );
  for (const heading of ["Hello {name}", "Hello {Number", "Hello {Numb er}"])
    expect(await change(heading)).toMatchObject({
      refused: {
        code: "invalid",
        problems: [{ path: "texts.en.heading" }],
      },
    });
  expect(await change("Hello", "accounts.code")).toMatchObject({
    refused: { problems: [{ path: "texts.en.heading" }] },
  });
});

it("sends a colleague what the page shows, before anything is saved", async () => {
  const site = await openSite();
  const draft = {
    ...parcel,
    texts: { heading: "On two wheels", subject: "a".repeat(190) + "{number}" },
  };
  const shown = await site.asStaff("email.preview", draft, asEditor);
  expect(shown.isReal).toBe(false);
  expect(shown.subject).toBe("a".repeat(190) + "ORD-2027-…");
  await site.asStaff("email.send_to_myself", draft, asEditor);
  const [sent] = await site.emails();
  expect(await site.asStaff("email.history", { id: parcel.id }, asEditor)).toMatchObject([
    { id: sent?.id, state: "captured", language: "en", template: parcel.id, test: true },
  ]);
  expect(sent).toMatchObject({
    to: "edda@school.example",
    subject: shown.subject,
    html: shown.html,
    text: shown.text,
  });
  const { languages } = await site.asStaff("email.open", { id: parcel.id }, asEditor);
  expect(languages[0]?.texts).toEqual({});
});

it("makes a link of an address that staff wrote, and not of one in a value", async () => {
  const site = await openSite();
  await reword(site, {
    opening: [null, "{number}\n\nThe way is on https://site.example/map. Bye, {number}"],
  });
  await site.tell({ to: "asha@home.example", number: "https://site.example/sign-out" });
  const [email] = await site.emails();
  const links = [...(email?.html ?? "").matchAll(/href="([^"]*)"/gu)].map(([, address]) => address);
  expect(links).toContain("https://site.example/map");
  expect(links).not.toContain("https://site.example/sign-out");
  expect(email?.text).toContain("on https://site.example/map. Bye, https://site.example/sign-out");
});

it("reports sender setup separately from reader refusal and resets status on a new address", async () => {
  let code: string | undefined = "E_SENDER_NOT_VERIFIED";
  const site = await openSite({
    binding: {
      send: async () => {
        if (code) throw Object.assign(new Error("refused"), { code });
        return { messageId: "1" };
      },
    },
  });
  const standing = async (to = "asha@home.example") => {
    await site.send({ to });
    await site.deliverAll();
    return site.asStaff("email.standing", {}, asEditor);
  };
  expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({ state: "unused" });
  expect(await standing()).toMatchObject({
    state: "unverified",
    lastSentAt: null,
    why: expect.stringContaining("hello@school.example"),
  });
  // Whoever puts the failed one away still reads it.
  const [problem] = await site.problems();
  await site.dismiss(problem?.failedJobs?.ids ?? []);
  expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({ state: "unverified" });
  code = undefined;
  expect(await standing()).toMatchObject({ state: "ready", why: null });
  code = "E_RECIPIENT_SUPPRESSED";
  // The page doesn't name whoever didn't get it, because this role may not see people.
  const refused = await standing("ben@home.example");
  expect(refused).toMatchObject({ state: "refused", why: null });
  expect(JSON.stringify(refused)).not.toContain("ben@home.example");
  // A release can give the site another address, of which nobody knows anything yet.
  code = undefined;
  expect(await standing()).toMatchObject({ state: "ready" });
  await site.changeSender("new@school.example");
  expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({
    state: "unused",
    lastSentAt: null,
  });
});

it.each([
  ["lost response", new Error("Response lost")],
  ["unknown error code", Object.assign(new Error("Response lost"), { code: "E_UNKNOWN" })],
] as const)(
  "holds a delivery after a binding's %s even if the queue replays it",
  async (_, error) => {
    const accepted: EmailMessageBuilder[] = [];
    const site = await openSite({
      binding: {
        send: async (email) => {
          accepted.push(email);
          throw error;
        },
      },
    });
    const request = { to: "asha@home.example", once: "enquiry:4" };
    await site.send(request);
    const [pending] = site.queue;
    assert.isDefined(pending);
    await site.deliver(pending);
    const [problem] = await site.problems();
    expect(problem?.failedJobs?.canRunAgain).toBe(false);
    expect(await site.runAgain(problem?.failedJobs?.ids ?? [])).toMatchObject({
      refused: { code: "not_found" },
    });
    await site.send(request);
    await site.deliverAll();
    expect(accepted).toMatchObject([{ to: request.to }]);
    expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
      { state: "uncertain", attempts: 1 },
    ]);
    expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({
      state: "uncertain",
      lastSentAt: null,
      why: expect.any(String),
    });
  },
);

it("shows an outstanding handoff without reporting a failure while the provider is answering", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<EmailSendResult>();
  const site = await openSite({
    clock,
    binding: {
      send: () => {
        started.resolve();
        return reply.promise;
      },
    },
  });
  await site.send({ to: "asha@home.example" });
  const work = site.deliverAll();
  await started.promise;
  try {
    expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
      { state: "queued", attempts: 1, trouble: null },
    ]);
    expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({ state: "unused" });
    clock.now += 61_000;
    expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
      { state: "uncertain", attempts: 1 },
    ]);
    expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({
      state: "uncertain",
      why: expect.any(String),
    });
  } finally {
    reply.resolve({ messageId: "receipt-3" });
    await work;
  }
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "accepted", attempts: 1, trouble: null },
  ]);
  expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({
    state: "ready",
    why: null,
  });
});

it("rechecks staff access after a host delay and does not queue a fresh attempt for a blocked code", async () => {
  const clock = { now: Date.UTC(2040, 0, 1, 12) };
  const roomAt = clock.now + 30_000;
  const staff: StaffReader[] = [
    { email: "ben@school.example", language: null, permissions: ["settings.edit"] },
  ];
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    clock,
    staff,
    binding: {
      send: async (email) => {
        if (clock.now < roomAt)
          throw Object.assign(new Error("Busy"), { code: "E_DAILY_LIMIT_EXCEEDED", roomAt });
        sent.push(email);
      },
    },
  });
  await site.send({ to: { staff: "settings.edit" } });
  await sendCode(site, "asha@home.example", roomAt + 60_000);
  await site.deliverAll();
  staff.length = 0;
  clock.now = roomAt;
  await site.deliverAll();
  expect(sent).toEqual([]);
  expect(await site.asStaff("email.history", {}, asEditor)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ state: "skipped", attempts: 1 }),
      expect.objectContaining({ state: "refused", attempts: 1 }),
    ]),
  );
});

it("names the host's address in the status and in a refusal, and asks for it only then", async () => {
  let asked = 0;
  let isVerified = true;
  const site = await openSite({
    binding: {
      send: async () => {
        if (!isVerified)
          throw Object.assign(new Error("refused"), { code: "E_SENDER_DOMAIN_NOT_CONFIGURED" });
        return { messageId: "1" };
      },
    },
    askSender: async () => {
      asked += 1;
      return "school@mail.sites.example";
    },
  });
  await site.changeSender("Mill Street <hello@school.example>");
  const standing = () => site.asStaff("email.standing", {}, asEditor);
  await site.send({ to: "asha@home.example" });
  await site.deliverAll();
  expect(asked).toBe(0);
  const from = "Mill Street <school@mail.sites.example>";
  expect(await standing()).toMatchObject({ state: "ready", from });

  isVerified = false;
  await site.send({ to: "ben@home.example" });
  await site.deliverAll();
  const refused = await standing();
  expect(refused).toMatchObject({
    state: "unverified",
    from,
    why: expect.stringMatching(
      /send from school@mail\.sites\.example.*Ask the installation administrator/u,
    ),
  });
  const said = JSON.stringify([refused, await site.problems()]);
  expect(said).not.toMatch(/hello@school\.example|Whoever looks after the site/u);

  // Readers see the same address, but nobody knows yet how the new setting does.
  await site.changeSender("Mill Street <office@school.example>");
  expect(await standing()).toMatchObject({ state: "unused", from, lastSentAt: null, why: null });
});
