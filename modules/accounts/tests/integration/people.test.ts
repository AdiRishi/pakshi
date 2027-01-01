import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { accountIn, openSite, signIn, visitorOf } from "../site.ts";

const ines = "ines@home.example";
const school = { kind: "text" } as const;
const everybody = {
  where: {},
  limit: 100,
  cursor: null,
};

type Site = Awaited<ReturnType<typeof openSite>>;

const change = async (site: Site, id: string, values: Json) => {
  const { version } = await site.call("accounts.open", { id });
  return site.ask("accounts.change", { id, version, values });
};

/** Somebody who ordered on the phone, and gave their address later. */
async function addCaller(site: Site) {
  const caller = { name: "Ines", phone: "+230 5123 4567" };
  const added = await site.ask("accounts.create", { person: caller, invite: false });
  expect(added).toMatchObject({
    ok: { name: "Ines", phone: "+23051234567", email: null, hasAccount: false },
  });
  const { id } = accountIn(added);
  expect(await change(site, id, { email: " Ines@Home.example" })).toMatchObject({
    ok: { email: ines, hasAccount: false },
  });
  return id;
}

it("finds people by their name and their school after an edit", async () => {
  const site = await openSite({ accounts: { fields: { school } } });
  const { id } = accountIn(
    await site.ask("accounts.add", {
      person: { email: ines, name: "Ines", school: "Hill Road" },
      invite: null,
    }),
  );
  await change(site, id, { name: "İpek", school: "École du Nord" });
  expect(await site.ask("accounts.list", { ...everybody, search: "ipek" })).toMatchObject({
    ok: { items: [{ id, name: "İpek" }] },
  });
  expect(
    await site.ask("accounts.page", { ...everybody, where: { school: { contains: "ECOLE" } } }),
  ).toMatchObject({ ok: { items: [{ id, school: "École du Nord" }] } });
});

it("distinguishes unanswered interests from an explicit empty selection", async () => {
  const interests = {
    kind: "select",
    options: ["art", "music"],
    many: true,
    optional: true,
  } as const;
  const site = await openSite({ accounts: { fields: { interests } } });
  const add = (email: string, interests: string[] | null) =>
    site.ask("accounts.add", { person: { email, interests }, invite: null });
  await add(ines, null);
  expect(await add("asha@home.example", [])).toMatchObject({ ok: { interests: [] } });
  await add("ravi@home.example", ["music"]);

  const find = (interests: Json) =>
    site.ask("accounts.page", { ...everybody, where: { interests } });
  expect(await find({ has: "music" })).toMatchObject({
    ok: { items: [{ email: "ravi@home.example" }] },
  });
  expect(await find(null)).toMatchObject({ ok: { items: [{ email: ines, interests: null }] } });
});

it("finds somebody by their local number after they gave an international one", async () => {
  const site = await openSite();
  const id = await site.findOrAdd({
    email: ines,
    name: "Ines",
    phone: "+44 7700 900123",
    language: "fr",
  });
  expect(
    await site.ask("accounts.list", { search: "07700 900123", limit: 10, cursor: null }),
  ).toMatchObject({ ok: { items: [{ id }] } });
});

it("keeps somebody without an account away from the site's code until they sign in", async () => {
  const site = await openSite({ accounts: { fields: { school } } });
  const id = await addCaller(site);
  expect(await site.ask("accounts.page", everybody)).toMatchObject({ ok: { items: [] } });
  expect(await site.ask("accounts.get", { by: { email: ines } })).toEqual({ ok: null });
  expect(await site.ask("accounts.update", { id, changes: { name: "X" } })).toMatchObject({
    refused: { code: "not_found" },
  });
  expect(
    await site.ask("accounts.list", { search: "1234 567", limit: 10, cursor: null }),
  ).toMatchObject({ ok: { items: [{ id }] } });
  // They have no value for it, and nobody has asked them yet.
  expect(await site.deploy({ fields: { school, town: { kind: "text" } } })).toBeUndefined();
  expect(await site.deploy({ fields: { school } })).toBeUndefined();
  expect(await site.events()).toEqual([]);

  const browser = site.browser();
  const details = await signIn(site, browser, ines);
  await browser.submit(details, "/pakshi/sign-in/details", { "field.school": "Hill Road" });
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: { id, name: "Ines", phone: "+23051234567", language: "en-GB", school: "Hill Road" },
  });
  await signIn(site, site.browser(), ines);
  expect(await site.events()).toMatchObject([
    { name: "account.created", event: { account: { id, email: ines, school: "Hill Road" } } },
    { name: "account.joined", event: { account: { id } } },
  ]);
});

it("lets nobody in on an invited site whom staff only wrote down, until they invite them", async () => {
  const tier = { kind: "text", visitor: "read" } as const;
  const site = await openSite({ accounts: { join: "invited", fields: { school, tier } } });
  const id = await addCaller(site);
  const browser = site.browser();
  await signIn(site, browser, ines);
  expect(visitorOf(browser).session).toBeNull();
  expect(await site.currentId(visitorOf(browser))).toBeNull();
  expect(await site.codeFor(ines)).toBe("");
  expect(await site.emails()).toMatchObject([{ to: ines, subject: "Signing in to Tom & <Asha>" }]);

  // The site asks them for their school, and nobody but staff can say the tier.
  const refused = await site.ask("accounts.invite", { id });
  expect(refused).toMatchObject({ refused: { problems: [{ path: "tier" }] } });
  await change(site, id, { tier: "Gold", language: "fr" });
  await site.call("accounts.invite", { id });
  expect(await site.emails(1)).toMatchObject([
    { to: ines, subject: "Vous avez un compte chez Tom & <Asha>" },
  ]);
  expect(await site.events()).toMatchObject([
    {
      name: "account.created",
      event: { needsDetails: true, account: { id, school: null, tier: "Gold" } },
    },
  ]);
});

it("joins an invited caller once with her original customer ID, tier and completed school", async () => {
  const tier = { kind: "text", visitor: "read" } as const;
  const site = await openSite({ accounts: { join: "invited", fields: { school, tier } } });
  const order = { email: ines, name: "Ines", phone: "+23051234567", language: "fr" };
  const id = await site.findOrAdd(order);
  await change(site, id, { tier: "Gold" });
  await site.ask("accounts.invite", { id });
  const browser = site.browser();
  const details = await signIn(site, browser, ines, "/orders");
  const visitor = visitorOf(browser);
  const path = "/pakshi/sign-in/details";
  expect(details.url.pathname).toBe(path);
  expect(await site.currentId(visitor)).toBeNull();
  expect(await site.ask("accounts.current", {}, { visitor })).toEqual({ ok: null });
  expect(await site.ask("accounts.open", { id })).toMatchObject({
    ok: { invitedAt: expect.any(Number), joinedAt: null, values: { tier: "Gold" } },
  });
  const resumed = await browser.open("/pakshi/sign-in?returnTo=/orders");
  const invalid = await browser.submit(resumed, path, { "field.school": " " });
  expect(invalid.status).toBe(422);
  const created = { name: "account.created", event: { account: { id, school: null } } };
  expect(await site.events()).toMatchObject([created]);

  const done = await browser.submit(invalid, path, {
    "field.school": "Hill Road",
    "field.tier": "Silver",
  });
  expect(done.url.pathname).toBe("/orders");
  await browser.submit(resumed, path, { "field.school": "Old Road" });
  const account = { id, school: "Hill Road", tier: "Gold", ...order };
  expect(await site.ask("accounts.current", {}, { visitor })).toMatchObject({ ok: account });
  expect(await site.findOrAdd(order)).toBe(id);
  expect(await site.events()).toMatchObject([
    created,
    { name: "account.joined", event: { account } },
  ]);
});

it("lets an invited customer finish after a release adds an optional field", async () => {
  const join = "invited";
  const site = await openSite({ accounts: { join, fields: { school } } });
  const id = await addCaller(site);
  await site.ask("accounts.invite", { id });
  const browser = site.browser();
  await signIn(site, browser, ines);

  const tier = { kind: "text", visitor: "read" } as const;
  expect(await site.deploy({ join, fields: { school, tier } })).toContain("accounts.tier");
  const city = { kind: "text", optional: true } as const;
  expect(await site.deploy({ join, fields: { school, city } })).toBeUndefined();
  expect(await site.currentId(visitorOf(browser))).toBeNull();
  const details = await browser.open("/pakshi/sign-in");
  await browser.submit(details, "/pakshi/sign-in/details", { "field.school": "Hill Road" });
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: { id, school: "Hill Road", city: null },
  });
  expect(await site.deploy({ join, fields: { school, city: { kind: "text" } } })).toContain(
    "accounts.city",
  );
});

it("fills missing answers by email for an invited customer without sending another invitation", async () => {
  const fields = {
    school,
    tier: { kind: "text", visitor: "read", default: "Gold" },
    city: { kind: "text" },
  } as const;
  const site = await openSite({ accounts: { join: "invited", fields } });
  const id = await addCaller(site);
  await change(site, id, { tier: "Gold" });
  await site.ask("accounts.invite", { id });
  const add = (answers: Json) => site.ask("accounts.add", { person: answers, invite: {} });
  const person = { email: ines, tier: "Silver", name: "Inez" };
  expect(await add({ ...person, city: "Leeds" })).toMatchObject({
    refused: { code: "invalid", fields: ["school"] },
  });
  const account = {
    id,
    name: "Ines",
    school: "Hill Road",
    tier: "Gold",
    city: "York",
  };
  expect(await add({ ...person, school: "Hill Road", city: "York" })).toMatchObject({
    ok: account,
  });
  expect(await add({ ...person, school: "Elm", city: "Leeds", language: "fr" })).toMatchObject({
    ok: { ...account, language: null },
  });
  expect(await site.emails()).toHaveLength(1);
  const created = {
    name: "account.created",
    event: { needsDetails: true, account: { id, school: null } },
  };
  expect(await site.events()).toMatchObject([created]);

  const browser = site.browser();
  expect((await signIn(site, browser, ines, "/orders")).url.pathname).toBe("/orders");
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: account,
  });
  expect(await site.events()).toMatchObject([
    created,
    { name: "account.joined", event: { account } },
  ]);
});

it("lets the site complete an invitation without signing in the customer", async () => {
  const site = await openSite({ accounts: { fields: { school } } });
  const id = await addCaller(site);
  await site.ask("accounts.invite", { id });
  expect(await site.ask("accounts.get", { by: { id } })).toEqual({ ok: null });
  expect(await site.ask("accounts.page", everybody)).toMatchObject({ ok: { items: [] } });
  const missing = { refused: { code: "invalid", fields: ["school"] } };
  expect(await site.ask("accounts.update", { id, changes: { name: "Inez" } })).toMatchObject(
    missing,
  );
  const browser = site.browser();
  await signIn(site, browser, ines);
  const account = { id, name: "Ines", school: "Hill Road" };
  expect(await site.ask("accounts.update", { id, changes: { school: "Hill Road" } })).toMatchObject(
    { ok: account },
  );
  expect(await site.ask("accounts.get", { by: { email: ines } })).toMatchObject({ ok: account });
  expect(await site.ask("accounts.page", everybody)).toMatchObject({ ok: { items: [account] } });
  expect(await site.currentId(visitorOf(browser))).toBeNull();
  expect((await browser.open("/pakshi/sign-in?returnTo=/orders")).url.pathname).toBe("/orders");
  expect(await site.currentId(visitorOf(browser))).toBe(id);
  expect(await site.events()).toMatchObject([
    { name: "account.created" },
    { name: "account.joined", event: { account } },
  ]);
});

it("gives an account to somebody whom the site's code adds, and keeps what staff wrote down", async () => {
  const site = await openSite({ accounts: { fields: { school } } });
  const id = await addCaller(site);
  const add = (name: string) =>
    site.ask("accounts.add", { person: { email: ines, name, school: "Hill Road" }, invite: {} });
  const account = { id, name: "Ines", phone: "+23051234567", school: "Hill Road" };
  // Anybody can type the address of somebody else into a form of the site.
  expect(await add("Mallory")).toMatchObject({ ok: account });
  expect(await add("Somebody else")).toMatchObject({ ok: account });
  expect(await site.emails()).toMatchObject([{ to: ines }]);
  expect(await site.events()).toMatchObject([
    { name: "account.created", event: { account: { ...account, email: ines } } },
  ]);
});

it("knows who orders again by the address alone, and changes nothing about them", async () => {
  const site = await openSite();
  const order = { email: " Ines@Home.example", name: "Ines", phone: "5123 4567", language: "fr" };
  const id = await site.findOrAdd(order);
  expect(await site.findOrAdd({ ...order, email: ines, name: "Somebody else" })).toBe(id);
  // Her brother has the same number and gave no address.
  expect(await site.findOrAdd({ ...order, email: null, name: "Luc" })).not.toBe(id);
  expect(await site.ask("accounts.open", { id })).toMatchObject({
    ok: { email: ines, name: "Ines", language: "fr", hasAccount: false, hasSignedIn: false },
  });
  expect(await site.events()).toEqual([]);

  const browser = site.browser();
  await signIn(site, browser, ines);
  expect(await site.currentId(visitorOf(browser))).toBe(id);
  expect(await site.findOrAdd(order)).toBe(id);
});

it("lets staff empty what a caller needn't have, and takes no odd value for a missing address", async () => {
  const site = await openSite({ accounts: { fields: { school } } });
  const id = await addCaller(site);
  await change(site, id, { school: "Hill Road" });
  expect(await change(site, id, { school: null })).toMatchObject({
    ok: { values: { school: null } },
  });
  expect(await change(site, id, { email: 5 })).toMatchObject({
    refused: { problems: [{ path: "email" }] },
  });
  expect(await site.ask("accounts.open", { id })).toMatchObject({ ok: { email: ines } });
});

it("lets staff correct an address until somebody has signed in with it", async () => {
  const site = await openSite();
  const add = async (email: string) =>
    accountIn(await site.ask("accounts.create", { person: { email }, invite: false })).id;
  const id = await add("innes@home.example");
  await add("ravi@home.example");
  expect(await change(site, id, { email: "ravi@home.example" })).toMatchObject({
    refused: { code: "duplicate" },
  });
  expect(await change(site, id, { email: null })).toMatchObject({
    refused: { problems: [{ path: "email" }] },
  });
  expect(await change(site, id, { email: ines })).toMatchObject({ ok: { email: ines } });

  // Whoever chose people to delete before that didn't know that this one would sign in.
  const { version } = await site.call("accounts.open", { id });
  await signIn(site, site.browser(), ines);
  expect(await site.ask("accounts.delete", { id, version })).toMatchObject({
    refused: { code: "condition" },
  });
  expect(await change(site, id, { email: "ravi2@home.example" })).toMatchObject({
    refused: { code: "invalid" },
  });
  expect(await site.ask("accounts.get", { by: { email: ines } })).toMatchObject({ ok: { id } });
});

const clerk = {
  id: "clerk",
  name: "Clea",
  email: "clea@school.example",
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
} as const;

it("refuses the entire group change if a group disappeared while staff were editing", async () => {
  const site = await openSite();
  const id = await site.findOrAdd({ email: ines, name: "Ines", phone: null, language: null });
  const wholesale = await site.call("groups.create", { name: "Wholesale" });
  const retail = await site.call("groups.create", { name: "Retail" });
  const alumni = await site.call("groups.create", { name: "Alumni" });
  await site.call("groups.join", { id, group: wholesale.id });
  await site.call("groups.delete", alumni);

  expect(
    await site.ask("groups.change", {
      id,
      join: [retail.id, alumni.id],
      leave: [wholesale.id],
      create: { once: crypto.randomUUID(), name: "Choir" },
    }),
  ).toMatchObject({ refused: { code: "not_found" } });
  expect(await site.call("groups.list", {})).toEqual([
    { ...retail, name: "Retail", people: 0 },
    { ...wholesale, name: "Wholesale", people: 1 },
  ]);
});

it("retries a group swap with a new group without replacing unrelated memberships", async () => {
  const site = await openSite();
  const id = await site.findOrAdd({ email: ines, name: "Ines", phone: null, language: null });
  const wholesale = await site.call("groups.create", { name: "Wholesale" });
  const retail = await site.call("groups.create", { name: "Retail" });
  await site.call("groups.join", { id, group: wholesale.id });
  const swap = {
    id,
    join: [retail.id],
    leave: [wholesale.id],
    create: { once: crypto.randomUUID(), name: " Alumni " },
  };
  const choir = await site.call("groups.create", { name: "Choir" });
  await site.call("groups.join", { id, group: choir.id });
  await site.call("groups.change", swap);
  await site.call("groups.change", swap);
  const memberships = async () =>
    (await site.call("accounts.open", { id })).groups.map((group) => group.name);
  expect(await memberships()).toEqual(["Alumni", "Choir", "Retail"]);

  await site.call("groups.leave", { id, group: retail.id });
  expect(await site.ask("groups.change", swap)).toMatchObject({ refused: { code: "condition" } });
  expect(await memberships()).toEqual(["Alumni", "Choir"]);
});

it("removes only the selected membership and preserves people when their group is deleted", async () => {
  const site = await openSite();
  const add = (name: string) =>
    site.findOrAdd({ email: `${name}@home.example`, name, phone: null, language: null });
  const asha = await add("asha");
  const ravi = await add("ravi");
  const { id: group } = await site.call("groups.create", { name: " Choir " });
  expect(await site.ask("groups.create", { name: "choir" })).toMatchObject({
    refused: { code: "duplicate", fields: ["name"] },
  });
  const band = await site.call("groups.create", { name: "Band" });
  await site.call("groups.join", { id: asha, group });
  await site.call("groups.join", { id: asha, group });
  await site.call("groups.join", { id: ravi, group });
  await site.call("groups.join", { id: asha, group: band.id });
  expect(await site.call("groups.list", {})).toEqual([
    { ...band, name: "Band", people: 1 },
    { id: group, name: "Choir", people: 2 },
  ]);

  await site.call("groups.leave", { id: asha, group });
  const choir = () =>
    site.call("accounts.list", { search: null, cursor: null, where: { "in.group": group } });
  expect((await choir()).items).toMatchObject([
    { id: ravi, groups: [{ id: group, name: "Choir" }] },
  ]);
  expect((await site.call("accounts.open", { id: asha })).groups).toEqual([
    { ...band, name: "Band" },
  ]);
  await site.call("groups.delete", { id: group });
  expect((await choir()).items).toEqual([]);
  expect(await site.call("accounts.open", { id: ravi })).toMatchObject({
    name: "ravi",
    groups: [],
  });
  expect(await site.ask("groups.join", { id: ravi, group })).toMatchObject({
    refused: { code: "not_found" },
  });
});

it("stops a clerk filtering by the school's tutor list when their role loses staff access", async () => {
  const site = await openSite();
  const { id } = await site.call("accounts.add", {
    person: { email: "tutor@school.example" },
    invite: null,
  });
  const pupil = await addCaller(site);
  const { id: group } = await site.call("groups.create", { name: "Choir" });
  await site.call("groups.join", { id: pupil, group });
  const find = (permissions: readonly ("people.read" | "staff.edit")[], where: Json) =>
    site.ask(
      "accounts.list",
      { search: null, where, cursor: null },
      { staff: { ...clerk, permissions } },
    );
  const tutors = { "in.tutors": true };
  expect(await find(["people.read", "staff.edit"], tutors)).toMatchObject({
    ok: { items: [{ id }] },
  });
  expect(await find(["people.read", "staff.edit"], { ...tutors, "in.group": group })).toMatchObject(
    { ok: { items: [] } },
  );
  expect(await find(["people.read"], tutors)).toMatchObject({ refused: { code: "not_allowed" } });
  expect(await find(["people.read"], { "in.group": group })).toMatchObject({
    ok: { items: [{ id: pupil }] },
  });
});
