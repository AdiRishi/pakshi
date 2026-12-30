import { expect, it } from "vitest";

import { openSite, signIn, visitorOf } from "../site.ts";

const email = "mira@home.example";
const classes = (options: readonly string[]) =>
  ({
    campus: { kind: "select", options },
    visits: { kind: "select", options, many: true, optional: true },
  }) as const;
const earlier = classes(["Mill", "Park"]);
const current = classes(["Park", "Lake"]);
const pupil = { email, name: "Mira", campus: "Mill", visits: ["Park", "Mill"], language: "fr" };

async function afterClosure() {
  const site = await openSite({ accounts: { fields: earlier } });
  const { id } = await site.call("accounts.add", { person: pupil, invite: null });
  expect(await site.deploy({ fields: current }, { languages: ["en-GB"] })).toBeUndefined();
  return { site, id };
}

it("lets staff keep a closed campus while changing visits and refuses it after removal", async () => {
  const { site, id } = await afterClosure();
  const change = async (campus: string, visits: string[]) =>
    site.ask("accounts.change", {
      id,
      version: (await site.call("accounts.open", { id })).version,
      values: { campus, visits },
    });
  expect(await change("Mill", ["Mill", "Lake"])).toMatchObject({
    ok: { values: { campus: "Mill", visits: ["Mill", "Lake"] } },
  });
  expect(await change("Lake", ["Lake"])).toMatchObject({ ok: { id } });
  expect(await change("Mill", ["Mill"])).toMatchObject({
    refused: { code: "invalid", fields: ["campus", "visits"] },
  });
  expect(await site.call("accounts.get", { by: { id } })).toMatchObject({
    campus: "Lake",
    visits: ["Lake"],
  });
});

it("allows a site to resubmit a pupil's answers but refuses them on a new account", async () => {
  const { site, id } = await afterClosure();
  const changes = { name: "Meera", campus: "Mill", language: "fr" };
  expect(await site.call("accounts.update", { id, changes })).toMatchObject({ id, ...changes });
  const person = { ...changes, email: "leo@home.example" };
  expect(await site.ask("accounts.add", { person, invite: null })).toMatchObject({
    refused: { code: "invalid", fields: ["language", "campus"] },
  });
});

it("keeps the visitor's saved language until they change it on a custom profile", async () => {
  const { site, id } = await afterClosure();
  const browser = site.browser();
  await signIn(site, browser, email);
  const save = (language: string) =>
    site.ask(
      "accounts.save",
      { changes: { campus: "Mill", language } },
      { visitor: visitorOf(browser) },
    );
  expect(await save("fr")).toMatchObject({ ok: { id, language: "fr", campus: "Mill" } });
  expect(await save("en-GB")).toMatchObject({ ok: { language: "en-GB" } });
  expect(await save("fr")).toMatchObject({ refused: { code: "invalid", fields: ["language"] } });
});

it("converts an imported contact with their original campus and fills only missing answers", async () => {
  const site = await openSite({ accounts: { fields: earlier } });
  const id = await site.bringIn({ email, name: "Mira", campus: "Mill" });
  expect(await site.deploy({ fields: current })).toBeUndefined();
  const add = (visits: string[]) =>
    site.ask("accounts.add", {
      person: { email, name: "Leo", campus: "Mill", visits },
      invite: {},
    });
  expect(await add(["Mill"])).toMatchObject({ refused: { code: "invalid", fields: ["visits"] } });
  expect(await site.call("accounts.open", { id })).toMatchObject({ hasAccount: false });
  expect(await add(["Lake"])).toMatchObject({
    ok: { id, name: "Mira", campus: "Mill", visits: ["Lake"] },
  });
  expect(await site.emails()).toMatchObject([{ to: email }]);
});

it("keeps a waiting contact's saved choices through invitation and checks the missing answer at sign-in", async () => {
  const join = "invited";
  const site = await openSite({ accounts: { join, fields: earlier } });
  const id = await site.bringIn({ email, visits: ["Mill"], language: "fr" });
  expect(
    await site.deploy({ join, fields: current }, { languages: ["en-GB", "hi"] }),
  ).toBeUndefined();
  await site.call("accounts.invite", { id });
  const [invitation] = await site.emails();
  expect(invitation?.text).toContain("Sign in");
  expect(invitation?.text).not.toContain("language=fr");
  const browser = site.browser();
  const details = await signIn(site, browser, email);
  const path = "/pakshi/sign-in/details";
  expect(details.url.pathname).toBe(path);
  const refused = await browser.submit(details, path, { "field.campus": "Mill" });
  expect(refused.status).toBe(422);
  expect(await site.currentId(visitorOf(browser))).toBeNull();
  await browser.submit(refused, path, { "field.campus": "Lake" });
  const saved = { id, visits: ["Mill"], language: "fr" };
  const account = { ...saved, campus: "Lake" };
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: account,
  });
  expect(await site.events()).toMatchObject([
    { name: "account.created", event: { needsDetails: true, account: { ...saved, campus: null } } },
    { name: "account.joined", event: { account } },
  ]);
});

it("checks an answer supplied by the site for a pending invitation against current options", async () => {
  const site = await openSite({ accounts: { fields: earlier } });
  const id = await site.bringIn({ email, visits: ["Mill"] });
  await site.call("accounts.invite", { id });
  expect(await site.deploy({ fields: current })).toBeUndefined();
  const finish = (campus: string) =>
    site.ask("accounts.add", { person: { email, campus }, invite: {} });
  expect(await finish("Mill")).toMatchObject({ refused: { code: "invalid", fields: ["campus"] } });
  expect(await site.call("accounts.get", { by: { id } })).toBeNull();
  expect(await finish("Park")).toMatchObject({ ok: { id, campus: "Park", visits: ["Mill"] } });
  expect(await site.emails()).toHaveLength(1);
});

it("reimports the same contact's campus without replacing a staff correction or allowing a new import to use it", async () => {
  const site = await openSite({ accounts: { fields: earlier } });
  const id = await site.bringIn(pupil);
  const { version } = await site.call("accounts.open", { id });
  await site.call("accounts.change", { id, version, values: { name: "Meera" } });
  expect(await site.deploy({ fields: current })).toBeUndefined();
  expect(await site.bringIn(pupil, id)).toBe(id);
  expect(await site.call("accounts.open", { id })).toMatchObject({
    name: "Meera",
    values: { campus: "Mill" },
  });
  await expect(site.bringIn({ email: "leo@home.example", campus: "Mill" })).rejects.toMatchObject({
    code: "invalid",
    fields: ["campus"],
  });
});

it("keeps saved choices when an app verifies a guest and uses current defaults for a new user", async () => {
  const settings = (campus: string) =>
    ({
      join: "app",
      signInWith: [],
      fields: { campus: { kind: "select", options: [campus], default: campus } },
    }) as const;
  const site = await openSite({ accounts: settings("Mill"), pages: { signIn: "/login" } });
  const id = await site.bringIn({ email, campus: "Mill" });
  expect(await site.deploy(settings("Lake"))).toBeUndefined();
  const sync = (id: string, email: string) =>
    site.call("accounts.sync", { id, email, emailVerified: true });
  expect(await sync("mira", email)).toMatchObject({ id, campus: "Mill" });
  expect(await sync("leo", "leo@home.example")).toMatchObject({ campus: "Lake" });
});

it("sends an address change notice in a supported language when the saved preference has been removed", async () => {
  const { site } = await afterClosure();
  const browser = site.browser();
  await signIn(site, browser, email);
  const path = "/pakshi/account/email";
  const next = "mira@school.example";
  const code = await browser.submit(await browser.open(path), path, { email: next });
  await browser.submit(code, `${path}/code`, { code: await site.codeFor(next) });
  expect((await site.emails()).findLast(({ to }) => to === email)?.subject).toContain(
    "was changed",
  );
});
