import type { OutgoingEmail } from "@repo/definition/wire";
import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";

import { asEditor, openSite } from "../site.ts";

afterEach(() => {
  vi.useRealTimers();
});

it("sends an email with a name of its own once, also when ten calls ask together", async () => {
  const site = await openSite();
  const reminder = { to: "asha@home.example", once: "reminder:asha" };
  const answers = await Promise.all(Array.from({ length: 10 }, () => site.send(reminder)));
  expect(answers).toEqual(Array.from({ length: 10 }, () => ({ ok: null })));
  await site.send({ ...reminder, subject: "Another text" }, { run: "a later job" });
  expect(await site.emails()).toHaveLength(1);
  // An extension doesn't know which names the site uses.
  await site.send(reminder, { extension: "seats" });
  expect(await site.emails()).toHaveLength(2);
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
  expect(delivered.filter(({ to }) => to === parent)).toHaveLength(3);
  expect(delivered.filter(({ to }) => to === "desk@school.example")).toHaveLength(3);
  for (let i = 0; i < 17; i++) expect(await site.send({ to: parent }, from)).toEqual({ ok: null });
  expect(await site.send({ to: parent }, from)).toMatchObject({ refused: { code: "too_many" } });
  expect(await site.send({ to: { staff: "people.read" } }, from)).toEqual({ ok: null });
});

it("limits a visitor across addresses without blocking a neighbour or a job", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-04T09:00:00Z") });
  const site = await openSite();
  const browser = { guest: "mira", session: null, preview: null, address: "192.0.2.10" };
  const send = (guest: string, to: string) => site.send({ to }, { browser: { ...browser, guest } });
  for (let i = 0; i < 20; i++)
    expect(await send("mira", `reader${i}@home.example`)).toEqual({ ok: null });
  expect(await send("mira", "next@home.example")).toMatchObject({ refused: { code: "too_many" } });
  expect(await send("jon", "jon@home.example")).toEqual({ ok: null });
  expect(await site.send({ to: "news@home.example" }, { run: "newsletter" })).toEqual({ ok: null });
  expect(await site.emails()).toHaveLength(22);
  vi.advanceTimersByTime(600_000);
  expect(await send("mira", "next@home.example")).toEqual({ ok: null });
});

it("keeps a session's daily limit across changes of guest cookie", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-04T09:00:00Z") });
  const site = await openSite();
  const send = () =>
    site.send(
      { to: "asha@home.example" },
      {
        browser: {
          session: "asha",
          guest: crypto.randomUUID(),
          preview: null,
          address: "192.0.2.1",
        },
      },
    );
  for (let i = 0; i < 100; i++) {
    expect(await send()).toEqual({ ok: null });
    vi.advanceTimersByTime(12 * 60_000);
  }
  expect(await send()).toMatchObject({ refused: { code: "too_many" } });
  vi.advanceTimersByTime(4 * 3_600_000);
  expect(await send()).toEqual({ ok: null });
});

it("doesn't repeat the emails of a job that runs again", async () => {
  const site = await openSite();
  const job = async (run: string) => {
    await site.send({ to: "asha@home.example", text: "Your seat is 4." }, { run });
    await site.send({ to: "asha@home.example", text: "Your seat is 5." }, { run });
  };
  await job("payment 1");
  await job("payment 1");
  expect((await site.emails()).map(({ text }) => text.split("\n")[0])).toEqual([
    "Your seat is 4.",
    "Your seat is 5.",
  ]);
  await job("payment 2");
  expect(await site.emails()).toHaveLength(4);
});

it("sends an email once when its job runs twice", async () => {
  const site = await openSite();
  await site.send({ to: "asha@home.example" });
  const [message] = site.queue;
  await Promise.all([site.deliver(message!), site.deliver(message!)]);
  expect(await site.emails()).toHaveLength(1);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "captured", attempts: 1, test: false },
  ]);
});

it("sends the files that hang on an email, and doesn't wait for one that is gone", async () => {
  const site = await openSite();
  const file = { name: "INV-1.pdf", type: "application/pdf", key: crypto.randomUUID() };
  await env.FILES.put(file.key, "%PDF");
  const attachments = [file, { ...file, key: "invoices/gone.pdf" }];
  await site.tell({ to: "asha@home.example", number: "1282", attachments });
  expect(await site.emails()).toMatchObject([
    { attachments: [{ name: "INV-1.pdf", type: "application/pdf", content: "JVBERg==" }] },
  ]);
});

it("gives up on an address that is refused, and waits when Cloudflare is busy", async () => {
  let code: string | undefined;
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    binding: {
      send: async (email) => {
        if (code) throw Object.assign(new Error("asha@home.example"), { code });
        sent.push(email);
        return { messageId: "1" };
      },
    },
  });
  await site.send({ to: "asha@home.example", replyTo: "office@school.example" });
  const message = site.queue.shift();
  code = "E_RATE_LIMIT_EXCEEDED";
  expect(await site.deliver(message!)).toBe(false);
  code = "E_RECIPIENT_SUPPRESSED";
  expect(await site.deliver(message!, 2)).toBe(true);
  expect(sent).toEqual([]);
  const [problem] = await site.problems();
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "refused", attempts: 2 },
  ]);
  code = undefined;
  await site.runAgain(problem?.failedJobs?.ids ?? []);
  await site.deliverAll();
  expect(sent).toMatchObject([
    {
      from: { name: "Tom & Asha's school", email: "hello@school.example" },
      to: "asha@home.example",
      replyTo: "office@school.example",
      subject: "Hello",
    },
  ]);
});

it("keeps letters until there is room for more, and sends a code meanwhile", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const roomAt = clock.now + 86_400_000;
  const sent: string[] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async (email, { purpose }) => {
        if (purpose === "letter" && clock.now < roomAt)
          throw Object.assign(new Error("No."), { code: "E_DAILY_LIMIT_EXCEEDED", roomAt });
        sent.push(`${purpose} to ${JSON.stringify(email.to)}`);
      },
    },
  });
  const unsubscribe = "https://school.example/letters/1";
  await site.send({ to: "asha@home.example", unsubscribe });
  await site.send({ to: "ravi@home.example", secret: true });
  await site.deliverAll();
  expect(sent).toEqual(['code to "ravi@home.example"']);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "accepted" },
    { state: "retrying" },
  ]);

  clock.now = roomAt;
  await site.deliverAll();
  expect(sent).toContain('letter to "asha@home.example"');
  expect(await site.problems()).toEqual([]);
});

it("keeps codes out of staff history and job recovery while the service is busy", async () => {
  let isBusy = true;
  const clock = { now: Date.now() };
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async (email: EmailMessage | EmailMessageBuilder) => {
        if ("raw" in email) throw new Error("Pakshi sends no raw message.");
        if (isBusy) throw Object.assign(new Error("No."), { code: "E_DAILY_LIMIT_EXCEEDED" });
        sent.push(email);
        return { messageId: "1" };
      },
    },
  });
  await site.send({
    to: "asha@home.example",
    subject: "1613 5817 is your code",
    text: "Your code is 1613 5817.",
    secret: true,
  });
  await site.deliverAll();
  const problems = await site.problems();
  expect(problems).toMatchObject([{ title: expect.stringContaining("asha@home.example") }]);
  expect(JSON.stringify(problems)).not.toContain("1613 5817");
  const history = await site.asStaff("email.history", {}, asEditor);
  expect(history).toMatchObject([{ state: "retrying", attempts: 1 }]);
  expect(JSON.stringify(history)).not.toMatch(/1613 5817|asha@home/u);

  isBusy = false;
  clock.now += 20_000;
  await site.deliverAll();
  expect(sent).toMatchObject([{ subject: "1613 5817 is your code" }]);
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
  const site = await openSite({ answer: async () => Response.json({ ok: { retry: true } }) });
  await site.send({ to: "asha@home.example" });
  const message = site.queue.shift();
  expect(await site.deliver(message!, 12)).toBe(true);
  const [problem] = await site.problems();
  const history = () => site.asStaff("email.history", {}, asEditor);
  expect(await history()).toMatchObject([{ state: "failed" }]);
  await site.dismiss(problem?.failedJobs?.ids ?? []);
  expect(await site.problems()).toEqual([]);
  expect(await history()).toMatchObject([{ state: "failed" }]);
});

it("tells staff once why many emails failed, and sends all of them again together", async () => {
  let isSetUp = false;
  const sent: EmailMessageBuilder[] = [];
  const site = await openSite({
    binding: {
      send: async (email: EmailMessage | EmailMessageBuilder) => {
        if ("raw" in email) throw new Error("Pakshi sends no raw message.");
        const code = email.to === "gone@home.example" ? "E_RECIPIENT_SUPPRESSED" : null;
        if (code || !isSetUp)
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
  expect(
    problems.map(({ failedJobs }) => failedJobs?.ids.length ?? 0).toSorted((a, b) => a - b),
  ).toEqual([1, 3]);
  isSetUp = true;
  const ids = problems.flatMap(({ failedJobs }) => failedJobs?.ids ?? []);
  expect(ids).toHaveLength(4);
  await site.runAgain(ids);
  await site.deliverAll();
  expect(sent).toHaveLength(3);
  expect(sent.map(({ to }) => to)).toEqual(
    expect.arrayContaining(["asha@home.example", "mira@home.example", "ravi@home.example"]),
  );
  expect(sent[0]?.headers).toEqual({
    "List-Unsubscribe": `<${unsubscribe}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  });
  expect(await site.problems()).toHaveLength(1);
});

it("withholds a queued email when a colleague loses permission", async () => {
  const staff = [
    { email: "mira@school.example", language: null, permissions: ["settings.edit"] as const },
  ];
  const site = await openSite({ staff });
  expect(await site.send({ to: { staff: "settings.edit" } })).toEqual({ ok: null });
  expect(site.queue).toHaveLength(1);
  staff.pop();
  expect(await site.emails()).toEqual([]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "skipped", attempts: 0 },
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

it("tells the caller that an address can't be right", async () => {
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

it("keeps a provider's copy of a sign-in code out of staff recovery", async () => {
  const site = await openSite({
    answer: async (request) => {
      const { input } = await request.json<{ input: OutgoingEmail }>();
      return Response.json({ ok: { refused: `Rejected ${input.subject}: ${input.text}` } });
    },
  });
  await site.send({
    to: "asha@home.example",
    secret: true,
    subject: "Sign in with 742915",
    text: "Open https://school.example/sign-in/private-ticket",
  });
  await site.deliverAll();
  const problems = await site.problems();
  expect(problems).toMatchObject([
    { title: expect.stringContaining("asha@home.example"), failedJobs: { canRunAgain: false } },
  ]);
  expect(JSON.stringify(problems)).not.toMatch(/742915|private-ticket/u);
});

it("retries a custom provider only when it confirms it did not accept the message", async () => {
  let busy = true;
  const clock = { now: Date.now() };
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
  await site.deliverAll();
  const [pending] = await site.asStaff("email.history", {}, asEditor);
  expect(pending).toMatchObject({ state: "retrying", attempts: 1 });
  busy = false;
  clock.now += 20_000;
  await site.deliverAll();
  expect(sent).toMatchObject([{ id: pending?.id, to: "asha@home.example" }]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "accepted", attempts: 2, trouble: null },
  ]);
});

it("holds a custom provider's message when it throws after accepting", async () => {
  const sent: OutgoingEmail[] = [];
  const site = await openSite({
    answer: async (request) => {
      const { input } = await request.json<{ input: OutgoingEmail }>();
      sent.push(input);
      throw new Error("Response lost");
    },
  });
  await site.send({ to: "asha@home.example" });
  site.queue.push(...site.queue);
  await site.deliverAll();
  expect(sent).toMatchObject([{ to: "asha@home.example" }]);
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "uncertain", attempts: 1 },
  ]);
  expect(await site.problems()).toMatchObject([{ failedJobs: { canRunAgain: false } }]);
});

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
  expect(shown.subject.length).toBeLessThanOrEqual(200);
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

it("says that emails work only while the last one went out", async () => {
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
  expect(await standing("ben@home.example")).toMatchObject({ state: "refused", why: null });
  // A release can give the site another address, of which nobody knows anything yet.
  code = undefined;
  expect(await standing()).toMatchObject({ state: "ready" });
  await site.changeSender("new@school.example");
  expect(await site.asStaff("email.standing", {}, asEditor)).toMatchObject({
    state: "unused",
    lastSentAt: null,
  });
});

it("holds a delivery with a lost response even if the queue replays it", async () => {
  const accepted: EmailMessageBuilder[] = [];
  const site = await openSite({
    binding: {
      send: async (email) => {
        accepted.push(email);
        throw new Error("Response lost");
      },
    },
  });
  const request = { to: "asha@home.example", once: "enquiry:4" };
  await site.send(request);
  const [pending] = site.queue;
  await site.deliver(pending!);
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
});

it("shows an outstanding handoff without reporting a failure while the provider is answering", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<EmailSendResult>();
  const site = await openSite({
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
    vi.advanceTimersByTime(61_000);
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
