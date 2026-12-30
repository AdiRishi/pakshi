import { type PressedBy, shopCollections, type SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { activity } from "@repo/kernel/contract";
import type { InputOf } from "@repo/module/contract";
import { createStaffClient } from "@repo/staff-client";
import { codeFrom } from "@repo/testing/authenticator";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { jobVersions } from "../../src/modules.ts";
import { inDatabase, rows } from "../support/database.ts";
import {
  advanceTo,
  askAsSite,
  handlersSeen,
  listing,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  signInAgain,
  siteOf,
  type Studio,
} from "../support/studio.ts";

const translated = true;
const site: SiteDefinition = siteOf({
  languages: ["en", "fr"],
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  payments: { currencies: { GBP: "stripe" } },
  roles: {
    desk: { label: "Desk", can: ["activity.read", "bookings.edit"] },
    watcher: { label: "Watcher", can: ["activity.read"] },
    writer: { label: "Writer", can: ["activity.read", "website.read"] },
  },
  collections: {
    bookings: {
      made: "records",
      owned: true,
      fields: {
        name: { kind: "text" },
        price: { kind: "money", currency: "GBP" },
        guest: { kind: "text", format: "email", optional: true },
        others: {
          kind: "list",
          optional: true,
          fields: { email: { kind: "text", format: "email" } },
        },
      },
    },
    news: {
      made: "content",
      fields: {
        title: { kind: "text", translated },
        body: { kind: "text", multiline: true },
        photo: { kind: "image", optional: true },
      },
    },
  },
});

const linesFor = async (studio: Studio, wanted: Partial<InputOf<typeof activity, "list">> = {}) =>
  (await studio.call("activity.list", { search: null, cursor: null, ...wanted })).items;

const pounds = (amount: number) => ({ $money: [amount * 100, "GBP"] });
const booking = { collection: "bookings", id: "asha" };

async function openDesk() {
  await openSite(site);
  const olga = await openAsOwner();
  const { id: accountId } = await olga.call("accounts.create", {
    person: { email: "asha@home.example", name: "Asha Rao" },
    invite: false,
  });
  const values = { name: "Asha", price: pounds(20), accountId };
  const { version } = await olga.call("records.create", { ...booking, values });
  return { olga, accountId, version };
}

it("writes down who changed what, and what was there before", async () => {
  const { olga, version } = await openDesk();
  const values = { price: pounds(25) };
  await olga.call("records.change", { ...booking, version, values });
  await expect(
    olga.call("records.change", { ...booking, version, values: { price: pounds(30) } }),
  ).rejects.toMatchObject({
    code: "condition",
  });
  const { record } = await olga.call("records.open", booking);
  expect(record.values).toMatchObject({ price: pounds(25) });
  await olga.call("records.export", {
    collection: "bookings",
    show: "all",
    search: null,
    where: {},
    orderBy: [],
  });
  const thing = { kind: "entry", ...booking, name: "Asha" };
  expect(await linesFor(olga, { kinds: ["entry", "collection"] })).toMatchObject([
    {
      operation: "records.export",
      by: { name: "Olga" },
      thing: { kind: "collection", name: "Bookings" },
      changes: [],
    },
    {
      operation: "records.change",
      by: { name: "Olga" },
      thing,
      changes: [{ label: "Price", before: pounds(20), after: pounds(25) }],
    },
    { operation: "records.create", thing, changes: [] },
  ]);
  const ofBooking = { thing: { kind: "entry", ...booking } };
  expect((await linesFor(olga, ofBooking)).map(({ operation }) => operation)).toEqual([
    "records.change",
    "records.create",
  ]);
});

it("saves no change without its line", async () => {
  const { olga, version } = await openDesk();
  await inDatabase((sql) => sql.exec("ALTER TABLE pakshi_activity RENAME TO gone"));
  const values = { name: "Mallory" };
  await expect(olga.call("records.change", { ...booking, version, values })).rejects.toThrow(
    "Pakshi could not do this",
  );
  await inDatabase((sql) => sql.exec("ALTER TABLE gone RENAME TO pakshi_activity"));
  expect((await olga.call("records.open", booking)).record.values).toMatchObject({ name: "Asha" });
});

it("keeps one line for a text that Studio saves while somebody types", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  const story = { collection: "news", id: "storm", seo: null };
  const type = (language: string, title: string, revision: string | null) =>
    olga.call("content.save_draft", { ...story, language, values: { title }, revision });
  const first = await type("en", "St", null);
  const second = await type("en", "Storm", first.revision);
  const third = await type("en", "Storm over Leeds", second.revision);
  const fourth = await type("fr", "Temp", third.revision);
  await type("fr", "Tempête", fourth.revision);
  expect(await linesFor(olga, { kinds: ["entry"] })).toMatchObject([
    {
      operation: "content.save_draft",
      thing: { name: "Storm over Leeds" },
      changes: [
        { label: "Title", before: "St", after: "Storm over Leeds" },
        { label: "Title (fr)", before: null, after: "Tempête" },
      ],
    },
  ]);
});

it("shows names and amounts only to those who may see them elsewhere", async () => {
  const { olga, version } = await openDesk();
  await olga.call("records.change", { ...booking, version, values: { price: pounds(25) } });
  const wanted = { kinds: ["entry"] } as const;
  const [seen] = await linesFor(await openAsColleague(olga, "Dora", "desk"), wanted);
  expect(seen).toMatchObject({
    thing: { name: "Asha" },
    changes: [{ label: "Price", before: { $money: null }, after: { $money: null } }],
  });
  const wim = await openAsColleague(olga, "Wim", "watcher");
  const [hidden] = await linesFor(wim, wanted);
  expect(hidden).toMatchObject({
    says: "Changed something that your role doesn't show",
    thing: { kind: "entry", collection: "bookings", id: null, name: null },
    changes: [],
  });
  // Nor does a search tell that there is somebody of that name.
  expect(await linesFor(wim, { search: "asha" })).toEqual([]);
  const mara = await openAsColleague(olga, "Mara", "bookkeeper");
  await expect(linesFor(mara)).rejects.toMatchObject({ code: "not_allowed" });
});

it("keeps who did what, also from somebody who deletes or erases what they changed", async () => {
  const { olga, version, accountId } = await openDesk();
  const dora = await openAsColleague(olga, "Dora", "desk");
  const second = { collection: "bookings", id: "ravi" };
  const { version: ravis } = await olga.call("records.create", {
    ...second,
    values: { name: "Ravi", price: pounds(10), accountId },
  });
  await dora.call("records.change", { ...booking, version, values: { name: "Mallory" } });
  await dora.call("records.delete", { ...booking, forever: false });
  await dora.call("records.change", { ...second, version: ravis, values: { name: "Mallory" } });
  await dora.call("records.delete", { ...second, forever: true });
  // The nightly tidying has forgotten the booking itself by then.
  await advanceTo(Date.now() + 32 * 86_400_000);
  await signInAgain(olga);
  const about = (id: string) =>
    linesFor(olga, { thing: { kind: "entry", collection: "bookings", id } });
  const by = { name: "Dora" };
  // It can still be brought back, so its page opens.
  expect(await about("asha")).toMatchObject([
    { by, says: "Deleted Mallory", thing: { isGone: false } },
    { by, changes: [{ label: "Name", before: "Asha", after: "Mallory" }] },
    { says: "Added Asha" },
  ]);
  const erased = await about("ravi");
  expect(erased).toMatchObject([
    {
      by,
      says: "Erased an entry of Bookings for good",
      thing: { name: null, isGone: true },
    },
    { by, changes: [{ label: "Name", before: null, after: null, isForgotten: true }] },
    { operation: "records.create" },
  ]);
  expect(JSON.stringify(erased)).not.toContain("Mallory");
});

it("forgets who somebody was together with their account", async () => {
  const { olga, accountId, version } = await openDesk();
  await olga.call("records.change", { ...booking, version, values: { name: "Asha R." } });
  await olga.call("accounts.delete", { id: accountId });
  const lines = await linesFor(olga);
  expect(lines.map(({ operation }) => operation)).toEqual([
    "accounts.delete",
    "records.change",
    "records.create",
    "accounts.create",
    "staff.invite_first_owner",
  ]);
  expect(lines[1]?.changes).toMatchObject([
    { label: "Name", before: null, after: null, isForgotten: true },
  ]);
  expect(JSON.stringify(lines)).not.toMatch(/asha r|asha@/iu);
});

it("writes down who put an email into other words, in which language", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  for (const [from, to] of [
    [null, "Merci"],
    ["Merci", "Merci : {title}"],
  ] as const)
    await olga.call("email.change", {
      id: "payments.paid",
      texts: { fr: { subject: { from, to } } },
    });
  const [line] = await linesFor(olga);
  expect(line).toMatchObject({
    by: { name: "Olga" },
    thing: { kind: "email", id: "payments.paid" },
    changes: [{ label: "Subject (français)", before: "Merci", after: "Merci : {title}" }],
  });
});

const pressedBy: PressedBy = {
  id: "olga",
  name: "Olga",
  press: "1",
  button: "Remind everybody",
  permissions: [],
  hasAuthenticator: false,
  passedSecondStep: false,
};
const plain = {
  parts: [{ text: "See you." }],
  replyTo: null,
  unsubscribe: null,
  once: null,
  secret: false,
};

it("does not link a past email to a new booking that reuses an erased ID", async () => {
  const { olga, accountId } = await openDesk();
  await askAsSite(
    "email.send",
    { ...plain, to: "asha@home.example", subject: "Tomorrow" },
    {
      ...pressedBy,
      record: booking,
    },
  );
  await settle();
  const [letter] = await olga.call("email.history", {});
  assert.isDefined(letter);
  const delivery = { delivery: letter.id };
  expect(await olga.call("email.source", delivery)).toEqual(booking);
  const copies = () => rows("SELECT state FROM email_copies WHERE delivery = ?", letter.id);
  expect(await copies()).toEqual([{ state: "available" }]);
  await olga.call("records.delete", { ...booking, forever: true });
  await olga.call("records.create", {
    ...booking,
    values: { name: "Another booking", price: pounds(15), accountId },
  });
  expect(await olga.call("email.source", delivery)).toBeNull();
  expect(await copies()).toEqual([]);
  expect(await olga.call("email.summary", { communication: letter.communication })).toEqual([
    { state: "captured", count: 1 },
  ]);
});

it("keeps a booking email when staff erase another record with the same address", async () => {
  const { olga, accountId } = await openDesk();
  const duplicate = { collection: "bookings", id: "duplicate" };
  const to = "asha@home.example";
  await olga.call("records.create", {
    ...duplicate,
    values: { name: "Duplicate", guest: to, price: pounds(20), accountId },
  });
  await askAsSite(
    "email.send",
    { ...plain, to, subject: "Tomorrow" },
    {
      ...pressedBy,
      record: booking,
    },
  );
  await settle();
  const [letter] = await olga.call("email.history", {});
  assert.isDefined(letter);
  const delivery = { delivery: letter.id };
  await olga.call("records.delete", { ...duplicate, forever: true });
  expect(await olga.call("email.source", delivery)).toEqual(booking);
  expect(await rows("SELECT state FROM email_copies WHERE delivery = ?", letter.id)).toEqual([
    { state: "available" },
  ]);
});

it("forgets an email to somebody without an account with their record, or an account of later", async () => {
  const { olga, accountId } = await openDesk();
  const evening = { collection: "bookings", id: "evening" };
  const send = async (to: string, pressed = pressedBy) =>
    askAsSite("email.send", { ...plain, to, subject: `For ${to}` }, pressed);
  // The record has no longer the address that this one went to.
  await send("ravis-old-one@home.example", { ...pressedBy, record: evening });
  for (const to of ["Ravi@home.example", "ravis-friend@home.example"]) await send(to);
  for (const to of ["mira@home.example", "jon@home.example"]) await send(to);
  const values = {
    name: "Table 4",
    price: pounds(20),
    guest: "ravi@home.example",
    others: [{ email: "ravis-friend@home.example" }],
    accountId,
  };
  await olga.call("records.create", { ...evening, values });
  await settle();
  const recipients = () =>
    rows(`SELECT address FROM email_recipients JOIN email_copies USING (delivery)
    WHERE state = 'available'`);
  expect(await recipients()).toHaveLength(5);
  const erased = { ...evening, change: "delete", if: null, forever: true };
  await askAsSite("data.write", { changes: [erased] }, null);
  const person = { email: "mira@home.example", name: "Mira" };
  const { id } = await olga.call("accounts.create", { person, invite: false });
  await olga.call("accounts.delete", { id });

  expect(await recipients()).toEqual([{ address: "jon@home.example" }]);
  const sent = await linesFor(olga, { together: pressedBy.press });
  expect(sent.map(({ changes }) => changes.map(({ after }) => after))).toEqual([
    ["jon@home.example"],
    [null],
    [null],
    [null],
    [null],
  ]);
  expect(
    JSON.stringify(await inDatabase((sql) => sql.exec("SELECT * FROM pakshi_activity").toArray())),
  ).not.toMatch(/ravi|mira/iu);
});

async function deliverJob(job: {
  readonly id: string;
  readonly name: string;
  readonly payload: Json;
}) {
  await rows(
    `INSERT INTO pakshi_jobs (id, name, payload, payload_version, due_at, revision) VALUES (?, ?, ?, ?, 0, ?)`,
    job.id,
    job.name,
    JSON.stringify(job.payload),
    jobVersions.get(job.name) ?? null,
    crypto.randomUUID(),
  );
  await settle();
}

const failToSend = (id: string, to: string) =>
  deliverJob({
    id,
    name: "email.deliver",
    payload: {
      id,
      to,
      replyTo: null,
      unsubscribe: null,
      subject: "Your table",
      parts: [],
      language: null,
      look: "site",
      // What it says is over, so it doesn't go out any more.
      until: 1,
    },
  });
const failed = async () =>
  inDatabase((sql) => sql.exec("SELECT id, payload FROM pakshi_jobs_failed").toArray());

it("erases failed delivery details and stops retries when staff erase a booking", async () => {
  const collection = "bookings";
  const bookings = siteOf({
    collections: {
      bookings: {
        made: "form",
        fields: { name: { kind: "text" }, guest: { kind: "text", format: "email" } },
      },
    },
    handlers: { ...site.handlers, events: [{ event: "form.submitted", name: "broken" }] },
  });
  await openSite(bookings);
  const olga = await openAsOwner();
  const body = new URLSearchParams({
    name: "Ravi Lee",
    guest: "ravi@home.example",
    "pakshi.waited": "60000",
  });
  const response = await onSite("/pakshi/forms/bookings", {
    method: "POST",
    body,
    headers: { Accept: "application/json" },
  });
  expect(await response.json()).toMatchObject({ sent: true });
  const letter = { ...plain, to: "Ravi@home.example", subject: "Your table" };
  expect((await askAsSite("email.send", letter, null)).ok).toBe(true);
  // The site stops sending email while the letter is still queued.
  const withoutEmail = { ...bookings };
  delete withoutEmail.email;
  await openSite(withoutEmail);
  await settle();
  expect(await olga.call("email.history", {})).toMatchObject([{ state: "skipped" }]);
  const [booking] = (await olga.call("records.list", { ...listing, collection, show: "all" }))
    .items;
  assert.isDefined(booking);
  const before = await failed();
  expect(before).toHaveLength(2);
  expect(JSON.stringify(before)).toContain("Ravi Lee");
  expect(JSON.stringify(before)).toContain("Your table");
  const handler = "event:form.submitted:broken";
  const seen = await handlersSeen();
  expect(seen).toContain(handler);

  await olga.call("records.delete", { collection, id: booking.id, forever: true });
  await advanceTo(Date.now() + 60_000);
  expect((await handlersSeen()).slice(seen.length)).not.toContain(handler);
  const after = await failed();
  expect(after).toHaveLength(1);
  expect(JSON.stringify(after)).not.toContain(booking.id);
  expect(JSON.stringify(after)).not.toMatch(/ravi|home\.example|Your table/iu);
  const problems = (await olga.call("attention.list", {})).filter(
    ({ section }) => section === "problem",
  );
  expect(problems).toMatchObject([{ failedJobs: { canRunAgain: false } }]);
  expect(JSON.stringify(problems)).not.toMatch(/ravi|home\.example/iu);
});

it("erases delivered copies at a former address without erasing a later reader's mail", async () => {
  const { olga, accountId } = await openDesk();
  const address = "asha@home.example";
  const send = async (to: string, subject: string) => {
    await askAsSite("email.send", { ...plain, to, subject }, pressedBy);
    await settle();
    const [letter] = await olga.call("email.history", {});
    assert.isDefined(letter);
    const [copy] = await rows("SELECT key FROM email_copies WHERE delivery = ?", letter.id);
    const key = copy?.key;
    assert(typeof key === "string");
    return key;
  };
  const original = await send(address, "Original booking");
  const { version } = await olga.call("accounts.open", { id: accountId });
  const next = "asha@work.example";
  await olga.call("accounts.change", { id: accountId, version, values: { email: next } });
  const current = await send(next, "Current booking");
  await olga.call("accounts.create", { person: { email: address }, invite: false });
  const other = await send(address, "Another reader");
  await olga.call("accounts.delete", { id: accountId });
  expect(await rows("SELECT key FROM email_copies WHERE key IS NOT NULL")).toEqual([
    { key: other },
  ]);
  await advanceTo(Date.now() + 2 * 86_400_000);
  expect(await env.FILES.head(original)).toBeNull();
  expect(await env.FILES.head(current)).toBeNull();
  expect(await env.FILES.head(other)).not.toBeNull();
});

it("takes an email that failed at a former address together with the account", async () => {
  const { olga, accountId } = await openDesk();
  const readdress = async (id: string, email: string) => {
    const { version } = await olga.call("accounts.open", { id });
    await olga.call("accounts.change", { id, version, values: { email } });
  };
  await failToSend("before", "asha@home.example");
  await readdress(accountId, "asha@work.example");
  await failToSend("after", "asha@home.example");
  await readdress(accountId, "asha@club.example");
  // Somebody else has this one of hers by now.
  const person = { email: "asha@work.example", name: "Asha Menon" };
  await olga.call("accounts.create", { person, invite: false });
  await failToSend("theirs", "asha@work.example");
  expect(await failed()).toHaveLength(3);

  await olga.call("accounts.delete", { id: accountId });
  expect(await failed()).toEqual([expect.objectContaining({ id: "theirs" })]);
});

it("sends a staff email once to each subscriber who can read the bookings", async () => {
  const { olga } = await openDesk();
  await openAsColleague(olga, "Dee", "desk");
  const wim = await openAsColleague(olga, "Wim", "watcher");
  const ben = await openAsColleague(olga, "Ben", "desk");
  await ben.call("staff.save_settings", { name: "Ben", getsEmails: false });
  const subject = "Private booking";
  const letter = { ...plain, to: { staff: "bookings.read" }, once: "booking:4", subject };
  await askAsSite("email.send", letter, pressedBy);
  await askAsSite("email.send", letter, pressedBy);
  await settle();
  const sent = (await readEmails()).filter((email) => email.subject === subject);
  expect(sent.map(({ to }) => to).toSorted()).toEqual(["dee@site.example", "olga@site.example"]);
  expect(await linesFor(wim, { search: subject })).toEqual([]);
});

it("shows an email that a button sent on the person who got it", async () => {
  const { olga, accountId } = await openDesk();
  for (const to of ["asha@home.example", "nobody@home.example"])
    await askAsSite("email.send", { ...plain, to, subject: "Tomorrow at six" }, pressedBy);
  // A job has no member of staff behind it.
  await askAsSite("email.send", { ...plain, to: "asha@home.example", subject: "News" }, null);

  await settle();
  const delivered = (await readEmails()).filter(({ to }) => to === "asha@home.example");
  expect(delivered.map(({ subject }) => subject).toSorted()).toEqual(["News", "Tomorrow at six"]);

  const person = { kind: "person", collection: null, id: accountId };
  const [line, ...others] = await linesFor(olga, { thing: person });
  expect(line).toMatchObject({
    operation: "email.send",
    thing: { ...person, name: "Tomorrow at six" },
    says: expect.stringContaining("Remind everybody"),
    by: { name: "Olga" },
    changes: [{ label: "To", after: "asha@home.example" }],
  });
  expect(others.map(({ operation }) => operation)).toEqual(["accounts.create"]);
  const wim = await openAsColleague(olga, "Wim", "watcher");
  const [seen] = await linesFor(wim, { search: "tomorrow" });
  expect(seen).toMatchObject({ says: expect.stringContaining("Tomorrow at six"), changes: [] });
});

it("shows nothing of any kind of thing to somebody who may only read the log", async () => {
  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite(
    siteOf({
      ...site,
      collections: {
        ...site.collections,
        ...shopCollections(shop),
        about: { made: "single", path: "/about", fields: { story: { kind: "text" } } },
      },
      shop,
      menus: { main: { label: "Main menu" } },
      handlers: {
        ...site.handlers,
        reports: [
          {
            name: "busy",
            label: "Secret salaries",
            needs: "payments.read",
            columns: { day: { kind: "date" }, people: { kind: "number" } },
          },
        ],
      },
    }),
  );
  const olga = await openAsOwner("Olga");
  const wim = await openAsColleague(olga, "Wim", "watcher");
  const listing = { search: null, where: {}, orderBy: [] };
  const { id: accountId } = await olga.call("accounts.create", {
    person: { name: "Asha Rao" },
    invite: false,
  });
  const values = { name: "Asha", price: pounds(20), accountId };
  await olga.call("records.create", { ...booking, values });
  await olga.call("records.export", { collection: "bookings", show: "all", ...listing });
  const password = "correct horse battery";
  const { address } = await olga.call("staff.connect_authenticator", { password });
  await olga.call("staff.confirm_authenticator", { code: await codeFrom(address) });
  // The code that she confirmed the app with counts only once, like the others.
  const turns = [1, -1];
  const withCode = createStaffClient({
    send: olga.send,
    askForCode: () => codeFrom(address, turns.shift()),
  });
  await withCode.call("reports.export", { name: "busy" });
  await withCode.call("staff.save_role", {
    id: "secret",
    label: "Secret role",
    can: ["news.edit"],
  });
  await olga.call("staff.save_view", {
    id: crypto.randomUUID(),
    name: "Secret list",
    isCounted: false,
    list: { operation: "records.list", collection: "bookings" },
    asked: { collection: "bookings", show: "all", ...listing },
    view: {},
  });
  await olga.call("email.change", {
    id: "payments.paid",
    texts: { fr: { subject: { from: null, to: "Merci" } } },
  });
  await olga.call("old_addresses.save", {
    path: "/secret",
    was: null,
    to: { address: "https://other.example" },
  });
  await olga.call("menus.save", { name: "main", revision: null, entries: [] });
  await olga.call("shop.save_delivery", {
    id: "post",
    revision: 0,
    name: { en: "Secret post" },
    help: {},
    goesTo: ["GB"],
    notTo: [],
    collects: false,
    price: { by: "order", price: { $money: [400, "GBP"] } },
    freeFrom: null,
    notFor: [],
  });
  await olga.call("pricing.save_promotion", {
    id: "secret",
    market: "default",
    revision: 0,
    code: "BIGSECRET50",
    takes: { percent: 50 },
    group: null,
    combineWithLists: false,
    least: null,
    from: null,
    until: null,
    most: null,
  });

  const lines = await linesFor(wim);
  expect(new Set(lines.map(({ thing }) => thing?.kind))).toEqual(
    new Set([
      "entry",
      "collection",
      "report",
      "person",
      "member",
      "role",
      "view",
      "email",
      "old_address",
      "menu",
      "delivery",
      "promotion",
    ]),
  );
  for (const line of lines)
    expect(line).toMatchObject({
      isHidden: true,
      thing: { id: null, name: null },
      changes: [],
    });
  expect(JSON.stringify(lines)).not.toMatch(/secret|asha|merci|other\.example|main menu|wim@/iu);
  for (const search of ["secret", "asha", "Main menu"]) {
    expect(await linesFor(olga, { search })).not.toEqual([]);
    expect(await linesFor(wim, { search })).toEqual([]);
  }
  // Whoever did it is known, and can be chosen.
  expect(await wim.call("activity.people", {})).toMatchObject([{ name: "Olga" }]);
});

it("hides a picture that only a product has from somebody who sees only the website", async () => {
  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite(
    siteOf({
      ...site,
      collections: { ...site.collections, ...shopCollections(shop) },
      shop,
    }),
  );
  const olga = await openAsOwner("Olga");
  const pixel =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const upload = async (name: string) =>
    olga.upload(new File([Uint8Array.fromBase64(pixel)], name, { type: "image/png" }), {
      accepts: { image: true, types: null, maxMb: null },
    });
  const [ofNews, ofHat] = [await upload("news.png"), await upload("secret.png")];
  const draft = { id: "one", language: "en", seo: null, revision: null };
  await olga.call("content.save_draft", {
    ...draft,
    collection: "news",
    values: { title: "News", photo: { $image: { id: ofNews.id, alt: "" } } },
  });
  await olga.call("content.save_draft", {
    ...draft,
    collection: "shop/products",
    values: {
      title: "Secret hat",
      images: [{ id: "i", image: { $image: { id: ofHat.id, alt: "" } } }],
    },
  });
  const seen = { alt: { en: "Seen" }, focus: { x: 0.5, y: 0.5 } };
  await olga.call("media.change", { ...seen, id: ofNews.id, name: "news.png" });
  await olga.call("media.change", { ...seen, id: ofHat.id, name: "secret.png" });
  const wes = await openAsColleague(olga, "Wes", "writer");
  expect(await linesFor(wes, { kinds: ["medium"], limit: 2 })).toMatchObject([
    { isHidden: true },
    { thing: { name: "news.png" } },
  ]);
});

it("names the unlisted stock item in the delivery log", async () => {
  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite(
    siteOf({ ...site, shop, collections: { ...site.collections, ...shopCollections(shop) } }),
  );
  const owner = await openAsOwner();
  const { id } = await owner.call("stock.create_item", { once: "button", name: "Spare button" });
  await owner.call("stock.expect", {
    item: id,
    id: "incoming",
    day: "2099-05-12",
    units: 20,
    sells: false,
  });
  const [delivery] = await linesFor(owner, { kinds: ["stock"] });
  expect(delivery).toMatchObject({ thing: { name: "Spare button" } });
});

it("removes a pending email from the queue when its recipient is erased", async () => {
  const { olga, accountId } = await openDesk();
  const to = "asha@home.example";
  const letter = { ...plain, to, subject: "See you Friday" };
  await askAsSite("email.send", letter, null);
  const [queued] = await olga.call("email.history", {});
  expect(queued).toMatchObject({ state: "queued", attempts: 0 });
  await olga.call("accounts.delete", { id: accountId });
  await settle();
  expect(await olga.call("email.history", {})).toContainEqual(
    expect.objectContaining({ id: queued?.id, state: "failed", attempts: 0 }),
  );
  expect((await readEmails()).some((mail) => mail.to === to)).toBe(false);
});
