import { assert, expect, it } from "vitest";

import { openSite, signIn } from "../site.ts";

const profile = "/pakshi/account";
const email = "ana@home.example";

async function signedIn() {
  const site = await openSite();
  const browser = site.browser();
  await signIn(site, browser, email);
  const page = await browser.open(profile);
  const read = () => site.call("accounts.get", { by: { email } });
  return { site, browser, page, read };
}

it.each([
  { kind: "valid", phone: "+44 7700 900123" },
  { kind: "invalid", phone: "not a phone" },
])("rejects a stale $kind profile before it can replace a staff correction", async ({ phone }) => {
  const { site, browser, page, read } = await signedIn();
  const account = await read();
  assert.isNotNull(account);
  const { id } = account;
  const { version } = await site.call("accounts.open", { id });
  await site.call("accounts.change", { id, version, values: { name: "Anna" } });
  const conflict = await browser.submit(page, profile, { name: "Ana", phone });
  expect(conflict.status).toBe(409);
  expect(await read()).toMatchObject({ name: "Anna", phone: null });
});

it("refuses an open profile after another person signs in", async () => {
  const { site, page } = await signedIn();
  const other = site.browser();
  const address = "lou@home.example";
  await signIn(site, other, address);
  expect((await other.submit(page, profile, { name: "Ana" })).status).toBe(409);
  expect(await site.call("accounts.get", { by: { email: address } })).toMatchObject({ name: null });
});

it("requires the version on a served profile", async () => {
  const { browser, page, read } = await signedIn();
  const body = new URLSearchParams(page.forms[0]?.values);
  body.delete("version");
  body.set("name", "Ana");
  expect((await browser.open(profile, { method: "POST", body })).status).toBe(409);
  expect(await read()).toMatchObject({ name: null });
});

it("keeps saved choices and language visible through a correction and removes them after replacement", async () => {
  const fields = (options: string[]) =>
    ({
      club: { kind: "select", options },
      interests: { kind: "select", options, many: true },
    }) as const;
  const site = await openSite({ accounts: { fields: fields(["Dance", "Choir"]) } });
  const person = { email, club: "Dance", interests: ["Choir", "Dance"], language: "fr" };
  const { id } = await site.call("accounts.add", { person, invite: null });
  const browser = site.browser();
  await signIn(site, browser, email);
  expect(
    await site.deploy({ fields: fields(["Choir", "Drama"]) }, { languages: ["en-GB"] }),
  ).toBeUndefined();
  const page = await browser.open(profile);
  expect(page.html).toMatch(/<option[^>]*value="Dance"[^>]*selected/u);
  expect(page.html).toMatch(/<option[^>]*value="fr"[^>]*selected/u);
  expect(page.forms[0]?.values).toContainEqual(["field.interests", "Dance"]);
  const keep = { "field.club": "Dance", language: "fr" };
  const error = await browser.submit(page, profile, { ...keep, phone: "wrong" });
  expect(error.status).toBe(422);
  expect(error.html).toMatch(/<option[^>]*value="fr"[^>]*selected/u);
  expect(error.forms[0]?.values).toContainEqual(["field.interests", "Dance"]);
  const saved = await browser.submit(error, profile, { ...keep, name: "Anna", phone: "" });
  expect(saved.status).toBe(200);
  const read = () => site.call("accounts.get", { by: { id } });
  expect(await read()).toMatchObject({ ...person, name: "Anna" });
  const changed = await browser.submit(saved, profile, {
    "field.club": "Drama",
    "field.interests": "Choir",
    language: "en-GB",
  });
  expect(changed.html).not.toContain("Dance");
  expect(changed.html).not.toContain('value="fr"');
  const refused = await browser.submit(changed, profile, keep);
  expect(refused.status).toBe(422);
  expect(refused.html).not.toContain('value="Dance"');
  expect(await read()).toMatchObject({ club: "Drama", interests: ["Choir"], language: "en-GB" });
});
