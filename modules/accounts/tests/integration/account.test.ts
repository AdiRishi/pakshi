import type { Json } from "@repo/definition/wire";
import * as Schema from "effect/Schema";
import { afterEach, expect, it, vi } from "vitest";

import { accountIn, openSite, signIn, visitorOf } from "../site.ts";

afterEach(() => vi.useRealTimers());

const asha = "asha@home.example";
const accountPage = "/pakshi/account";

const fields = {
  school: { kind: "text" },
  lessons: { kind: "number", min: 0, default: 3 },
  role: { kind: "select", options: ["pupil", "teacher"], default: "pupil", visitor: "read" },
  desk: { kind: "text", default: "Pays late", visitor: "hidden" },
  notes: { kind: "text", optional: true, private: true },
  photo: { kind: "file", optional: true, visitor: "hidden" },
} as const;

it("asks for the required fields before there is an account, and never for one that the person can't change", async () => {
  const site = await openSite({ accounts: { fields } });
  const browser = site.browser();
  const details = await signIn(site, browser, asha, "/courses");
  expect(details.url.pathname).toBe("/pakshi/sign-in/details");
  const inputs = details.forms[0]?.values.map(([name]) => name) ?? [];
  expect(inputs.filter((name) => name.startsWith("field."))).toEqual(["field.school"]);
  const empty = await browser.submit(details, "/pakshi/sign-in/details", { "field.school": " " });
  expect(empty.status).toBe(422);
  expect(await site.ask("accounts.get", { by: { email: asha } })).toEqual({ ok: null });

  const done = await browser.submit(empty, "/pakshi/sign-in/details", {
    "field.school": "Hill Road",
    "field.role": "teacher",
  });
  expect(done.url.pathname).toBe("/courses");
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: { school: "Hill Road", role: "pupil", lessons: 3 },
  });

  const page = await browser.open(accountPage);
  // They read what they may see and not change, and nothing of what the site hides from them.
  expect(page.html).toMatch(/<dt>Role<\/dt>\s*<dd>pupil<\/dd>/u);
  expect(page.html).not.toContain("Pays late");
  const saved = await browser.submit(page, accountPage, {
    name: "Asha",
    "field.notes": "Can't come on Mondays",
    "field.lessons": "-1",
  });
  expect(saved.html).toContain("This can&#39;t be below 0.");
  await browser.submit(page, accountPage, {
    name: "Asha",
    "field.notes": "Can't come on Mondays",
    "field.role": "teacher",
  });
  const account = accountIn(
    await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }),
  );
  expect(account).toMatchObject({ name: "Asha", role: "pupil" });
  // The site's code has to ask for a private field, and accounts have no way to ask yet.
  expect(account).not.toHaveProperty("notes");
  // A page may return all that it got.
  expect(account).not.toHaveProperty("desk");
  expect((await browser.open(accountPage)).html).toContain("Can&#39;t come on Mondays");
});

it("counts every change that comes at the same moment, and refuses what breaks a rule", async () => {
  const site = await openSite({ accounts: { join: "invited", fields } });
  expect(await site.ask("accounts.add", { person: { email: asha }, invite: null })).toMatchObject({
    refused: { code: "invalid", fields: ["school"] },
  });
  const person = { email: asha, school: "Hill Road" };
  const added = await Promise.all(
    Array.from({ length: 5 }, () => site.ask("accounts.add", { person, invite: null })),
  );
  const ids = new Set(added.map((answer) => accountIn(answer).id));
  expect(ids.size).toBe(1);
  const [id = ""] = ids;
  expect(await site.events()).toHaveLength(1);

  await Promise.all(
    Array.from({ length: 6 }, () =>
      site.ask("accounts.update", { id, changes: { lessons: { add: 2 } } }),
    ),
  );
  expect(await site.ask("accounts.get", { by: { id } })).toMatchObject({ ok: { lessons: 15 } });

  const photos = Array.from({ length: 6 }, (_, index) => new File([`${index}`], `${index}.txt`));
  const changes = { photo: { $file: 0 }, lessons: { add: 1 } };
  await Promise.all(
    photos.map((photo) => site.ask("accounts.update", { id, changes }, { files: [photo] })),
  );
  // A change that had to be tried again didn't save its photo again.
  expect(await site.rows("SELECT id FROM files")).toHaveLength(photos.length);
  await site.ask("accounts.update", { id, changes: { lessons: { add: -6 } } });
  expect(
    await site.ask("accounts.update", { id, changes: { lessons: { add: -16 } } }),
  ).toMatchObject({ refused: { code: "out_of_range", fields: ["lessons"] } });
  expect(
    await site.ask("accounts.update", { id, changes: { rol: "teacher", name: "Asha" } }),
  ).toMatchObject({ refused: { message: expect.stringContaining("accounts.rol isn't a field") } });
});

it("invites whom the site's code adds, once, and nobody who had an account", async () => {
  const site = await openSite({ accounts: { join: "invited" }, pages: { signIn: "/welcome" } });
  const add = (email: string, invite: { from?: string; text?: string } | null) =>
    site.ask("accounts.add", { person: { email }, invite });
  await add(asha, { from: "Mira Lal" });
  await add(asha, {});
  await add("ravi@home.example", null);
  await add("ravi@home.example", {});
  await add("jon@home.example", { text: "Your locker is number {4}." });
  const [first, second, ...others] = await site.emails();
  expect(first).toMatchObject({
    to: asha,
    text: expect.stringContaining("Mira Lal has made you an account."),
  });
  // Words of the site's code stay as they are, and the way in stands below them.
  expect(second?.text).toMatch(
    /is number \{4\}\.\n\nSign in\nhttps:\/\/school.example\/welcome\n/u,
  );
  expect(others).toEqual([]);
});

it("lets staff add and invite somebody, and change what the person can't", async () => {
  const site = await openSite({ accounts: { join: "invited", fields } });
  const create = (person: Json) => site.ask("accounts.create", { person, invite: true });
  expect(await create({ email: "asha", school: null })).toMatchObject({
    refused: { problems: [{ path: "email" }, { path: "school", message: "Please fill this in." }] },
  });
  const { id } = accountIn(
    await create({ email: " Asha@Home.example ", school: "Hill Road", role: "teacher" }),
  );
  const invitations = (await site.emails()).filter(({ to }) => to === asha);
  expect(invitations).toMatchObject([
    { text: expect.stringContaining("https://school.example/pakshi/sign-in") },
  ]);
  expect(await create({ email: asha, school: "Mill Lane" })).toMatchObject({
    refused: { code: "duplicate", problems: [{ path: "email" }] },
  });
  expect(await site.emails()).toHaveLength(1);

  const browser = site.browser();
  await signIn(site, browser, asha);
  const current = () => site.ask("accounts.current", {}, { visitor: visitorOf(browser) });
  expect(await current()).toMatchObject({ ok: { id, role: "teacher", school: "Hill Road" } });
  const { version = null } = accountIn(await site.ask("accounts.open", { id }));
  const demote = { id, version, values: { role: "pupil", notes: "Moved up" } };
  expect(await site.ask("accounts.change", demote)).toMatchObject({
    ok: { values: { role: "pupil", notes: "Moved up", school: "Hill Road" } },
  });
  // They haven't seen what they changed a moment ago.
  expect(await site.ask("accounts.change", demote)).toMatchObject({
    refused: { code: "condition" },
  });
  expect(await current()).toMatchObject({ ok: { role: "pupil" } });
});

it("knows who is signed in inside a transaction", async () => {
  const site = await openSite();
  const browser = site.browser();
  await signIn(site, browser, asha);
  const visitor = visitorOf(browser);
  const { id } = accountIn(await site.ask("accounts.current", {}, { visitor }));
  expect(await site.inOneGo(visitor)).toBe(id);
});

it("signs out everywhere", async () => {
  const site = await openSite();
  const [phone, laptop] = [site.browser(), site.browser()];
  await signIn(site, phone, asha);
  await signIn(site, laptop, asha);
  const old = visitorOf(laptop);
  await phone.submit(await phone.open(accountPage), `${accountPage}/sign-out-everywhere`);
  expect(await site.currentId(old)).toBeNull();
});

it("deletes an account after a fresh sign-in, and leaves nothing of it behind", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
  const site = await openSite({ accounts: { fields: { photo: { kind: "file" } } } });
  const browser = site.browser();
  const details = await signIn(site, browser, asha);
  await browser.submit(details, "/pakshi/sign-in/details", {
    "field.photo": new File(["me"], "me.txt", { type: "text/plain" }),
  });
  const { id } = accountIn(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }));
  await site.rows(`INSERT INTO carts VALUES ('${id}')`);

  const deletePage = `${accountPage}/delete`;
  vi.setSystemTime(new Date("2027-01-02T09:00:00Z"));
  const again = await browser.submit(await browser.open(deletePage), deletePage);
  expect(again.url.pathname).toBe("/pakshi/sign-in");
  expect(await site.ask("accounts.get", { by: { id } })).toMatchObject({ ok: { id } });

  const code = await browser.submit(again, "/pakshi/sign-in", { email: asha });
  const back = await browser.submit(code, "/pakshi/sign-in/code", {
    code: await site.codeFor(asha),
  });
  expect(back.url.pathname).toBe(deletePage);
  // Somebody whose address ends with this one waits for a code.
  const natasha = site.browser();
  const start = await natasha.open("/pakshi/sign-in");
  await natasha.submit(start, "/pakshi/sign-in", { email: `nat${asha}` });
  const done = await browser.submit(back, deletePage);
  expect(done.url.pathname).toBe("/");
  expect(visitorOf(browser).session).toBeNull();
  expect((await site.events()).at(-1)).toMatchObject({
    name: "account.deleted",
    event: { accountId: id },
  });

  expect(await site.rows("SELECT identifier FROM accounts_codes")).toEqual([
    { identifier: `sign-in-otp-nat${asha}` },
  ]);
  for (const table of ["accounts", "accounts_sessions", "accounts_passkeys", "files_used", "carts"])
    expect(await site.rows(`SELECT * FROM ${table}`)).toEqual([]);
});

it("leaves a time as it is when somebody saves the page, and refuses one that no clock shows", async () => {
  const call = { kind: "datetime", optional: true } as const;
  const site = await openSite({ accounts: { fields: { call } }, timeZone: "Europe/London" });
  const browser = site.browser();
  await signIn(site, browser, asha);
  const { id } = accountIn(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }));
  const time = { $date: "2027-07-01T08:30:45.000Z" };
  await site.ask("accounts.update", { id, changes: { call: time } });
  const page = await browser.open(accountPage);
  expect(page.forms[0]?.values).toContainEqual(["field.call", "2027-07-01T09:30"]);
  for (const name of ["Asha", "Asha R", "Asha Rao"])
    await browser.submit(await browser.open(accountPage), accountPage, { name });
  expect(await site.ask("accounts.get", { by: { id } })).toMatchObject({
    ok: { name: "Asha Rao", call: time },
  });

  // The clocks go from 01:00 to 02:00 that night.
  const skipped = await browser.submit(page, accountPage, { "field.call": "2027-03-28T01:30" });
  expect(skipped.status).toBe(422);
  // In autumn there are two of these, and the first one counts.
  await browser.submit(page, accountPage, { "field.call": "2027-10-31T01:30" });
  expect(await site.ask("accounts.get", { by: { id } })).toMatchObject({
    ok: { call: { $date: "2027-10-31T00:30:00.000Z" } },
  });
});

it("reads an amount as people write it, and refuses what it can't read for sure", async () => {
  const fields = {
    budget: { kind: "money", currency: "GBP", optional: true },
    lessons: { kind: "number", decimals: 2, optional: true },
  } as const;
  const site = await openSite({ accounts: { fields } });
  const browser = site.browser();
  await signIn(site, browser, asha);
  const page = await browser.open(accountPage);
  await browser.submit(page, accountPage, { "field.budget": "1,234.50", "field.lessons": "2,5" });
  const current = () => site.ask("accounts.current", {}, { visitor: visitorOf(browser) });
  const read = { budget: { $money: [123_450, "GBP"] }, lessons: 2.5 };
  expect(await current()).toMatchObject({ ok: read });
  for (const typed of ["1e3", "0x10", "1.250"])
    for (const name of ["field.budget", "field.lessons"])
      expect((await browser.submit(page, accountPage, { [name]: typed })).status).toBe(422);
  expect(await current()).toMatchObject({ ok: read });
});

it("never reads a value as another kind, and finds it again when its field comes back", async () => {
  const optional = true;
  const credit = (currency: string) => ({ kind: "money", currency, optional }) as const;
  const joined = { kind: "text", optional } as const;
  const photo = { kind: "file", optional } as const;
  const first = { credit: credit("INR"), joined, photo };
  const site = await openSite({ accounts: { fields: first } });
  const person = {
    email: asha,
    credit: { $money: [50_000, "INR"] },
    joined: "last spring",
    photo: { $file: 0 },
  };
  const file = new File(["me"], "me.txt", { type: "text/plain" });
  const { id } = accountIn(
    await site.ask("accounts.add", { person, invite: null }, { files: [file] }),
  );
  const read = () => site.ask("accounts.get", { by: { id } });

  await site.deploy({ fields: { credit: credit("GBP"), joined: { kind: "datetime", optional } } });
  expect(await read()).toMatchObject({ ok: { credit: null, joined: null } });
  await site.ask("accounts.update", { id, changes: { credit: { $money: [700, "GBP"] } } });
  // Nothing in this release knows the photo, and it is still in use.
  expect(await site.rows("SELECT file_id FROM files_used")).toHaveLength(1);

  await site.deploy({ fields: first });
  expect(await read()).toMatchObject({
    ok: {
      credit: { $money: [50_000, "INR"] },
      joined: "last spring",
      photo: { $stored: { name: "me.txt" } },
    },
  });
});

it("asks everybody for the name that a site requires, and nobody can take it away again", async () => {
  const site = await openSite({ accounts: { required: ["name"] } });
  const browser = site.browser();
  const details = await signIn(site, browser, asha, "/courses");
  const empty = await browser.submit(details, "/pakshi/sign-in/details", { "field.name": " " });
  expect(empty.status).toBe(422);
  expect(await site.ask("accounts.get", { by: { email: asha } })).toEqual({ ok: null });
  await browser.submit(empty, "/pakshi/sign-in/details", { "field.name": "Asha" });
  const whoIsIn = () => site.ask("accounts.current", {}, { visitor: visitorOf(browser) });
  expect(await whoIsIn()).toMatchObject({ ok: { name: "Asha" } });

  const page = await browser.open(accountPage);
  expect((await browser.submit(page, accountPage, { name: "" })).status).toBe(422);
  expect(await whoIsIn()).toMatchObject({ ok: { name: "Asha" } });

  expect(await site.deploy({ required: ["name", "phone"] })).toBe(
    'accounts.phone is required, but 1 account has no value for it. Fill it in under People in Studio first, or take "phone" out of accounts.required.',
  );
});

it("refuses a release that needs something that accounts don't have", async () => {
  const site = await openSite();
  const { id } = accountIn(
    await site.ask("accounts.add", { person: { email: asha }, invite: null }),
  );
  const school = { kind: "text" } as const;
  expect(await site.deploy({ fields: { school } })).toBe(
    "accounts.school is required, but 1 account has no value for it. Give it a default, or make it optional: true.",
  );
  await site.deploy({ fields: { school: { ...school, optional: true } } });
  await site.ask("accounts.update", { id, changes: { school: "Hill Road" } });
  await site.deploy({ fields: { school } });
  await site.deploy({ fields: { school, level: { kind: "number", default: 1 } } });
  expect(await site.ask("accounts.get", { by: { id } })).toMatchObject({
    ok: { school: "Hill Road", level: 1 },
  });
});

it("asks a returning member for a phone required again after rollback without welcoming them twice", async () => {
  const strict = { required: ["phone"] } as const;
  const site = await openSite({ accounts: strict });
  await site.deploy({});
  const browser = site.browser();
  await site.ask("accounts.add", { person: { email: asha }, invite: {} });
  await signIn(site, browser, asha);
  const visitor = visitorOf(browser);
  const id = accountIn(await site.ask("accounts.current", {}, { visitor })).id;
  const { joinedAt } = accountIn(await site.ask("accounts.open", { id }));
  await site.deploy(strict);
  expect(await site.ask("accounts.current", {}, { visitor })).toEqual({ ok: null });
  expect(await site.currentId(visitor)).toBeNull();
  expect(
    await site.ask("accounts.add", {
      person: { email: asha, phone: "+44 7700 900321" },
      invite: null,
    }),
  ).toMatchObject({ refused: { code: "invalid", fields: ["phone"] } });
  const details = await browser.open("/pakshi/account");
  await browser.submit(details, "/pakshi/sign-in/details", { "field.phone": "+44 7700 900123" });
  expect(await site.ask("accounts.current", {}, { visitor })).toMatchObject({
    ok: { id, phone: "+447700900123" },
  });
  expect(await site.ask("accounts.open", { id })).toMatchObject({ ok: { joinedAt } });
  expect(await site.events()).toMatchObject([
    { name: "account.created", event: { needsDetails: false } },
    { name: "account.joined", event: { account: { id } } },
  ]);
});

it("checks a release again that visitors never got", async () => {
  const site = await openSite();
  const next = { fields: { school: { kind: "text" } } } as const;
  await site.prepare(next);
  await site.ask("accounts.add", { person: { email: asha }, invite: null });
  expect(await site.deploy(next)).toContain("1 account has no value for it");
});

it("lists all accounts in pages, narrowed by the site's own fields", async () => {
  const letters = { kind: "boolean", visitor: "hidden" } as const;
  const partner = { kind: "reference", to: "partners", optional: true, visitor: "hidden" } as const;
  const site = await openSite({ accounts: { fields: { ...fields, letters, partner } } });
  const add = (name: string, more: { [field: string]: string | number | boolean }) =>
    site.ask("accounts.add", {
      person: { email: `${name}@home.example`, name, school: "Hill Road", ...more },
      invite: null,
    });
  await add("asha", { letters: true, lessons: 8, partner: "p1" });
  await add("ravi", { letters: true, role: "teacher" });
  await add("mira", {});
  const Page = Schema.Struct({
    ok: Schema.Struct({
      items: Schema.Array(
        Schema.StructWithRest(Schema.Struct({ name: Schema.String }), [
          Schema.Record(Schema.String, Schema.Json),
        ]),
      ),
      nextCursor: Schema.NullOr(Schema.String),
    }),
  });
  const everybody = {
    where: {},
    limit: 100,
    cursor: null,
  };
  const page = async (where: Json, more: { limit?: number; cursor?: string | null } = {}) => {
    const input = { ...everybody, where, ...more };
    return Schema.decodeUnknownSync(Page)(await site.ask("accounts.page", input)).ok;
  };
  const names = async (where: Json) => (await page(where)).items.map(({ name }) => name).toSorted();

  expect(await names({})).toEqual(["asha", "mira", "ravi"]);
  expect(await names({ letters: true })).toEqual(["asha", "ravi"]);
  // Both kept no answer, so they have the default.
  expect(await names({ letters: true, role: "pupil" })).toEqual(["asha"]);
  expect(await names({ lessons: { lt: 5 }, name: { contains: "R" } })).toEqual(["mira", "ravi"]);
  expect(await names({ role: { in: ["teacher"] }, email: { not: "x@home.example" } })).toEqual([
    "ravi",
  ]);
  expect(await names({ partner: null, letters: true })).toEqual(["ravi"]);

  const first = await page({}, { limit: 2 });
  const second = await page({}, { limit: 2, cursor: first.nextCursor });
  expect(second.nextCursor).toBeNull();
  expect([...first.items, ...second.items].map(({ name }) => name).toSorted()).toEqual([
    "asha",
    "mira",
    "ravi",
  ]);
  expect(first.items[0]).not.toHaveProperty("notes");
  expect(await site.ask("accounts.page", { ...everybody, where: { photo: "x" } })).toMatchObject({
    refused: { message: expect.stringContaining("There is no accounts.photo to filter by") },
  });
  expect((await page({}, { limit: 2, cursor: "?" })).items).toEqual(first.items);
});
