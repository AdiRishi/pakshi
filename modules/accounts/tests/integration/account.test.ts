import type { Json } from "@repo/definition/wire";
import { assert, expect, it } from "vitest";

import { textIn } from "../browser.ts";
import { accountIn, openSite, signIn, visitorOf } from "../site.ts";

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

it("requires a school before joining and ignores a role supplied by the pupil", async () => {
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
});

it("lets a pupil edit private notes without exposing staff fields or changing their role", async () => {
  const site = await openSite({ accounts: { fields } });
  const browser = site.browser();
  await site.call("accounts.add", { person: { email: asha, school: "Hill Road" }, invite: null });
  await signIn(site, browser, asha);
  const page = await browser.open(accountPage);
  expect(page.html).toContain("pupil");
  expect(page.html).not.toContain("Pays late");
  const saved = await browser.submit(page, accountPage, {
    name: "Asha",
    "field.notes": "Can't come on Mondays",
    "field.lessons": "-1",
  });
  expect(saved.status).toBe(422);
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: { name: null, lessons: 3 },
  });
  await browser.submit(page, accountPage, {
    name: "Asha",
    "field.notes": "Can't come on Mondays",
    "field.role": "teacher",
  });
  const account = accountIn(
    await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }),
  );
  expect(account).toMatchObject({ name: "Asha", role: "pupil" });
  expect(account).not.toHaveProperty("notes");
  expect(account).not.toHaveProperty("desk");
  expect(await site.call("accounts.open", { id: account.id })).toMatchObject({
    values: { notes: "Can't come on Mondays", desk: "Pays late" },
  });
  const reopened = await browser.open(accountPage);
  expect(reopened.forms[0]?.values).toContainEqual(["field.notes", "Can't come on Mondays"]);
});

it("creates one account and sends one invitation for competing requests to the same address", async () => {
  const site = await openSite({ accounts: { join: "invited", fields } });
  expect(await site.ask("accounts.add", { person: { email: asha }, invite: null })).toMatchObject({
    refused: { code: "invalid", fields: ["school"] },
  });
  const add = (email: string) =>
    site.call("accounts.add", { person: { email, school: "Hill Road" }, invite: {} });
  const [first, second] = await Promise.all([add(asha), add(" Asha@Home.example ")]);
  expect(second.id).toBe(first.id);
  expect(await site.events()).toMatchObject([
    { name: "account.created", event: { account: { id: first.id, email: asha } } },
  ]);
  expect(await site.emails()).toMatchObject([{ to: asha }]);
});

it("applies every lesson credit once while competing uploads replace the profile photo", async () => {
  const site = await openSite({ accounts: { fields } });
  const { id } = await site.call("accounts.add", {
    person: { email: asha, school: "Hill Road" },
    invite: null,
  });
  const add = () => site.call("accounts.update", { id, changes: { lessons: { add: 2 } } });
  await Promise.all([add(), add(), add()]);
  const read = () => site.call("accounts.get", { by: { id } });
  expect(await read()).toMatchObject({ lessons: 9 });

  const upload = (name: string) =>
    site.call(
      "accounts.update",
      {
        id,
        changes: { photo: { $file: 0 }, lessons: { add: 1 } },
      },
      { files: [new File([name], name)] },
    );
  const [front, side] = await Promise.all([upload("front.txt"), upload("side.txt")]);
  expect(front).toMatchObject({ photo: { $stored: { name: "front.txt" } } });
  expect(side).toMatchObject({ photo: { $stored: { name: "side.txt" } } });
  expect(await read()).toMatchObject({ lessons: 11 });
  const { version } = await site.call("accounts.open", { id });
  const { files } = await site.call("accounts.copy", { id, version });
  expect(files).toMatchObject([{ name: expect.stringMatching(/^(front|side)\.txt$/u) }]);
});

it("leaves the profile intact when an edit would overdraw lessons or names an unknown field", async () => {
  const site = await openSite({ accounts: { fields } });
  const { id } = await site.call("accounts.add", {
    person: { email: asha, school: "Hill Road" },
    invite: null,
  });
  const edit = (changes: Json) => site.ask("accounts.update", { id, changes });
  expect(await edit({ lessons: { add: -2 } })).toMatchObject({ ok: { lessons: 1 } });
  expect(await edit({ lessons: { add: -2 }, name: "Asha" })).toMatchObject({
    refused: { code: "out_of_range", fields: ["lessons"] },
  });
  expect(await edit({ rol: "teacher", name: "Asha" })).toMatchObject({
    refused: { fields: ["rol"] },
  });
  expect(await site.call("accounts.get", { by: { id } })).toMatchObject({
    name: null,
    role: "pupil",
    lessons: 1,
  });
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
  const invitations = await site.emails();
  expect(invitations.map(({ to }) => to).toSorted()).toEqual([asha, "jon@home.example"]);
  const welcome = "https://school.example/welcome";
  const forAsha = invitations.find(({ to }) => to === asha);
  expect(forAsha?.text).toContain("Mira Lal");
  expect(forAsha?.text.split(/\s+/u)).toContain(welcome);
  const forJon = invitations.find(({ to }) => to === "jon@home.example");
  const afterOpening = forJon?.text.split("Your locker is number {4}.")[1];
  expect(afterOpening?.split(/\s+/u)).toContain(welcome);
});

it("invites the new teacher once and identifies invalid and duplicate contact details", async () => {
  const site = await openSite({ accounts: { join: "invited", fields } });
  const create = (person: Json) => site.ask("accounts.create", { person, invite: true });
  expect(await create({ email: "asha", school: null })).toMatchObject({
    refused: { problems: [{ path: "email" }, { path: "school" }] },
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
  expect(await site.inOneGo(visitorOf(browser))).toBe(id);
});

it("shows a demotion immediately and lets a colleague retry a stale edit without restoring the role", async () => {
  const site = await openSite({ accounts: { fields } });
  const { id } = await site.call("accounts.create", {
    person: { email: asha, school: "Hill Road", role: "teacher" },
    invite: false,
  });
  const browser = site.browser();
  await signIn(site, browser, asha);
  const current = () => site.ask("accounts.current", {}, { visitor: visitorOf(browser) });
  expect(await current()).toMatchObject({ ok: { id, role: "teacher" } });
  const { version } = await site.call("accounts.open", { id });
  await site.call("accounts.change", {
    id,
    version,
    values: { role: "pupil", notes: "Transferred" },
  });
  expect(await current()).toMatchObject({ ok: { id, role: "pupil" } });

  const school = "Mill Lane";
  expect(
    await site.ask("accounts.change", { id, version, values: { role: "teacher", school } }),
  ).toMatchObject({
    refused: { code: "condition" },
  });
  expect(await site.ask("accounts.copy", { id, version })).toMatchObject({
    refused: { code: "condition" },
  });
  const fresh = await site.call("accounts.open", { id });
  expect(fresh.values).toMatchObject({ role: "pupil", notes: "Transferred", school: "Hill Road" });
  await site.call("accounts.change", { id, version: fresh.version, values: { school } });
  expect(await current()).toMatchObject({ ok: { id, role: "pupil", school } });
});

it("signs out both the current phone and the laptop from the account page", async () => {
  const site = await openSite();
  const [phone, laptop] = [site.browser(), site.browser()];
  await signIn(site, phone, asha);
  await signIn(site, laptop, asha);
  const old = visitorOf(laptop);
  const here = visitorOf(phone);
  expect(await site.currentId(old)).toBeTypeOf("string");
  expect(await site.currentId(here)).toBe(await site.currentId(old));
  await phone.submit(await phone.open(accountPage), `${accountPage}/sign-out-everywhere`);
  expect(await site.currentId(old)).toBeNull();
  expect(await site.currentId(here)).toBeNull();
});

const payments = { currencies: { GBP: "stripe" } };
const tax = { name: "VAT", percent: 20 };
const shop = { deliverTo: ["GB"], fields: {} };

it.each([
  { name: "a newsletter", settings: {}, warnings: [] },
  { name: "a membership site", settings: { payments }, warnings: ["subscription", "transaction"] },
  {
    name: "a tutor who charges VAT",
    settings: { payments: { ...payments, tax } },
    warnings: ["subscription", "transaction", "invoice"],
  },
  {
    name: "a shop",
    settings: { payments, shop },
    warnings: ["subscription", "transaction", "invoice", "order"],
  },
])(
  "explains only the consequences of account deletion that apply to $name",
  async ({ settings, warnings }) => {
    const site = await openSite(settings);
    const browser = site.browser();
    await signIn(site, browser, asha);
    const page = await browser.open(`${accountPage}/delete`);
    const warning = await textIn(page, "main p");
    expect(warning).toContain(asha);
    expect(warning).toContain("can't recover");
    const topics = ["subscription", "transaction", "invoice", "order"];
    const words = warning.toLowerCase().split(/\W+/u);
    expect(topics.filter((topic) => words.includes(topic) || words.includes(`${topic}s`))).toEqual(
      warnings,
    );
  },
);

it("requires a fresh sign-in to erase the profile and leaves another customer's pending code usable", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ clock, accounts: { fields: { photo: { kind: "file" } } } });
  const browser = site.browser();
  const details = await signIn(site, browser, asha);
  await browser.submit(details, "/pakshi/sign-in/details", {
    "field.photo": new File(["me"], "me.txt", { type: "text/plain" }),
  });
  const { id } = accountIn(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }));
  const { version } = await site.call("accounts.open", { id });
  const copy = await site.call("accounts.copy", { id, version });
  const photo = copy.files?.[0];
  assert.isDefined(photo);
  const uploaded = () => site.describeFiles([photo.id]);
  expect((await uploaded()).get(photo.id)).toMatchObject({ name: "me.txt" });

  const deletePage = `${accountPage}/delete`;
  clock.now += 86_400_000;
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
  const waiting = await natasha.submit(start, "/pakshi/sign-in", { email: `nat${asha}` });
  const done = await browser.submit(back, deletePage);
  expect(done.url.pathname).toBe("/");
  expect(visitorOf(browser).session).toBeNull();
  expect(await site.ask("accounts.open", { id })).toMatchObject({ refused: { code: "not_found" } });
  expect(await site.call("accounts.get", { by: { email: asha } })).toBeNull();
  expect((await uploaded()).has(photo.id)).toBe(false);
  expect(await site.ask("accounts.copy", { id, version })).toMatchObject({
    refused: { code: "not_found" },
  });
  await natasha.submit(waiting, "/pakshi/sign-in/code", { code: await site.codeFor(`nat${asha}`) });
  expect((await natasha.open("/pakshi/sign-in")).url.pathname).toBe("/pakshi/sign-in/details");
  expect((await site.events()).filter(({ name }) => name === "account.deleted")).toMatchObject([
    { name: "account.deleted", event: { accountId: id } },
  ]);
});

it("keeps a merged guest and app member erased after recovery without repeating the deletion event", async () => {
  const site = await openSite({
    pages: { signIn: "/login" },
    accounts: { join: "app", signInWith: [] },
  });
  const guest = await site.findOrAdd({ email: asha, phone: null, name: "Asha", language: "fr" });
  const user = { id: "student-42", email: asha, emailVerified: false };
  const member = await site.call("accounts.sync", user);
  expect(member.id).not.toBe(guest);
  const other = await site.findOrAdd({
    email: "ravi@home.example",
    name: "Ravi",
    phone: null,
    language: null,
  });
  const { id: group } = await site.call("groups.create", { name: "Choir" });
  await site.call("groups.join", { group, id: guest });
  await site.call("groups.join", { group, id: other });
  await site.settle();
  const restore = await site.backUp();

  await site.call("accounts.sync", { ...user, emailVerified: true });
  expect((await site.call("accounts.open", { id: member.id })).groups).toEqual([
    { id: group, name: "Choir" },
  ]);
  await site.call("groups.rename", { id: group, name: "Senior choir" });
  await site.call("accounts.delete_user", { userId: user.id });
  expect(await site.call("groups.list", {})).toEqual([
    { id: group, name: "Senior choir", people: 1 },
  ]);
  await site.settle();
  await restore();

  expect(await site.call("accounts.get", { by: { userId: user.id } })).toBeNull();
  expect((await site.call("accounts.list", { search: null, cursor: null })).items).toMatchObject([
    { id: other, name: "Ravi", groups: [{ id: group }] },
  ]);
  expect(await site.call("groups.list", {})).toEqual([{ id: group, name: "Choir", people: 1 }]);
  expect((await site.events()).filter(({ name }) => name === "account.deleted")).toMatchObject([
    { name: "account.deleted", event: { accountId: member.id } },
  ]);
});

it("preserves hidden seconds when the visitor edits only their name in London", async () => {
  const call = { kind: "datetime", optional: true } as const;
  const site = await openSite({ accounts: { fields: { call } }, timeZone: "Europe/London" });
  const browser = site.browser();
  await signIn(site, browser, asha);
  const { id } = accountIn(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }));
  const time = { $date: "2027-07-01T08:30:45.000Z" };
  await site.ask("accounts.update", { id, changes: { call: time } });
  const page = await browser.open(accountPage);
  expect(page.forms[0]?.values).toContainEqual(["field.call", "2027-07-01T09:30"]);
  await browser.submit(page, accountPage, { name: "Asha Rao" });
  expect(await site.call("accounts.get", { by: { id } })).toMatchObject({
    name: "Asha Rao",
    call: time,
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
      expect(
        (await browser.submit(await browser.open(accountPage), accountPage, { [name]: typed }))
          .status,
      ).toBe(422);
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
  expect(await read()).toMatchObject({ ok: { credit: { $money: [700, "GBP"] } } });

  const { version } = await site.call("accounts.open", { id });
  const copy = await site.call("accounts.copy", { id, version });
  expect(copy.data).toHaveProperty("person.fields", {
    credit: { $money: [700, "GBP"] },
    joined: null,
  });
  expect(copy.files).toEqual([]);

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

  expect(await site.deploy({ required: ["name", "phone"] })).toContain("accounts.phone");
});

it("refuses a release that needs something that accounts don't have", async () => {
  const site = await openSite();
  const { id } = accountIn(
    await site.ask("accounts.add", { person: { email: asha }, invite: null }),
  );
  const school = { kind: "text" } as const;
  expect(await site.deploy({ fields: { school } })).toContain("accounts.school");
  expect(await site.deploy({ fields: { school: { ...school, optional: true } } })).toBeUndefined();
  await site.ask("accounts.update", { id, changes: { school: "Hill Road" } });
  expect(await site.deploy({ fields: { school } })).toBeUndefined();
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
  expect(await site.deploy(strict)).toBeUndefined();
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
  expect(await site.deploy(next)).toContain("accounts.school");
});

it("filters on defaults, explicit choices and empty references together", async () => {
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
  const everybody = { where: {}, limit: 100, cursor: null };
  const names = async (where: Record<string, Json>) => {
    const { items } = await site.call("accounts.page", { ...everybody, where });
    return items.map(({ name }) => name).toSorted((a, b) => String(a).localeCompare(String(b)));
  };

  expect(await names({})).toEqual(["asha", "mira", "ravi"]);
  expect(await names({ letters: true })).toEqual(["asha", "ravi"]);
  expect(await names({ letters: true, role: "pupil" })).toEqual(["asha"]);
  expect(await names({ lessons: { lt: 5 }, name: { contains: "R" } })).toEqual(["mira", "ravi"]);
  expect(await names({ role: { in: ["teacher"] }, email: { not: "x@home.example" } })).toEqual([
    "ravi",
  ]);
  expect(await names({ partner: null, letters: true })).toEqual(["ravi"]);

  expect(await site.ask("accounts.page", { ...everybody, where: { photo: "x" } })).toMatchObject({
    refused: { code: "invalid", fields: ["photo"] },
  });
});

it("pages through equally recent accounts once each without disclosing private notes", async () => {
  const site = await openSite({ accounts: { fields }, clock: { now: Date.now() } });
  for (const name of ["asha", "mira", "ravi"]) {
    const person = { email: `${name}@home.example`, name, school: "Hill Road", notes: "Private" };
    await site.call("accounts.add", { person, invite: null });
  }
  const page = (cursor: string | null) =>
    site.call("accounts.page", { where: {}, limit: 2, cursor });
  const first = await page(null);
  expect(first.items).toHaveLength(2);
  const second = await page(first.nextCursor);
  expect(second.nextCursor).toBeNull();
  const people = [...first.items, ...second.items];
  expect(people).toHaveLength(3);
  expect(new Set(people.map(({ name }) => name))).toEqual(new Set(["asha", "mira", "ravi"]));
  for (const person of people) expect(person).not.toHaveProperty("notes");
  expect((await page("?")).items).toEqual(first.items);
});

it("shows a dinar budget as a French page writes it, and keeps it when only the name changes", async () => {
  const fields = {
    budget: { kind: "money", currency: "KWD", optional: true },
    ratio: { kind: "number", decimals: 3, optional: true },
  } as const;
  const site = await openSite({ accounts: { fields }, languages: ["fr"] });
  const person = { email: asha, budget: { $money: [1250, "KWD"] }, ratio: 1.25 };
  const { id } = await site.call("accounts.add", { person, invite: null });
  const browser = site.browser();
  await signIn(site, browser, asha);
  const read = () => site.call("accounts.get", { by: { id } });
  const page = await browser.open(accountPage);
  expect(page.forms[0]?.values).toContainEqual(["field.budget", "1,250"]);
  expect(page.forms[0]?.values).toContainEqual(["field.ratio", "1,25"]);
  await browser.submit(page, accountPage, { name: "Asha" });
  expect(await read()).toMatchObject({ ...person, name: "Asha" });

  // On this page it could have a thousand in it, or a part of a dinar.
  const unclear = await browser.submit(await browser.open(accountPage), accountPage, {
    "field.budget": "1.250",
  });
  expect(unclear.status).toBe(422);
  expect(await read()).toMatchObject(person);
  await browser.submit(unclear, accountPage, { "field.budget": "2 500,5", "field.ratio": "0,125" });
  expect(await read()).toMatchObject({ budget: { $money: [2_500_500, "KWD"] }, ratio: 0.125 });
  await browser.submit(await browser.open(accountPage), accountPage, { "field.budget": "" });
  expect(await read()).toMatchObject({ budget: null, ratio: 0.125 });
});
