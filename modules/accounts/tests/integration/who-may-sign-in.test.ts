import { expect, it } from "vitest";

import { accountIn, openSite, signIn, visitorOf } from "../site.ts";

type Site = Awaited<ReturnType<typeof openSite>>;

const school = { join: { domains: ["school.example"] } } as const;
const ann = "ann@school.example";

/** Whether somebody gets in with the newest code that went to their address. */
async function comesIn(site: Site, email: string) {
  const browser = site.browser();
  await signIn(site, browser, email);
  return (await site.currentId(visitorOf(browser))) !== null;
}

it("lets in the people of a domain and whom staff invite, and nobody whose address only looks like it", async () => {
  const site = await openSite({ accounts: school });
  expect(await comesIn(site, "Ann@School.example")).toBe(true);
  for (const email of [
    "eve@home.example",
    "eve@old.school.example",
    "eve@school.example.net",
    "eve@myschool.example",
  ])
    expect(await comesIn(site, email)).toBe(false);
  expect(await site.events()).toHaveLength(2);

  await site.ask("accounts.add", { person: { email: "tutor@home.example" }, invite: null });
  expect(await comesIn(site, "tutor@home.example")).toBe(true);
});

it("signs people out with the release that takes their domain away, and keeps whom staff invited", async () => {
  const site = await openSite({ accounts: school });
  const [pupil, tutor] = [site.browser(), site.browser()];
  await signIn(site, pupil, ann);
  await site.ask("accounts.add", { person: { email: "tutor@home.example" }, invite: null });
  await signIn(site, tutor, "tutor@home.example");
  const seen = async () => ({
    pupil: (await site.currentId(visitorOf(pupil))) !== null,
    tutor: (await site.currentId(visitorOf(tutor))) !== null,
    byCode: await site.ask("accounts.get", { by: { email: ann } }),
  });
  expect(await seen()).toMatchObject({ pupil: true, tutor: true, byCode: { ok: { email: ann } } });

  await site.deploy({ join: { domains: ["college.example"] } });
  expect(await seen()).toEqual({ pupil: false, tutor: true, byCode: { ok: null } });
  expect(await comesIn(site, ann)).toBe(false);

  await site.ask("accounts.add", { person: { email: ann }, invite: null });
  expect(await comesIn(site, ann)).toBe(true);
});

it("keeps somebody out who was blocked, whatever the site is open to, until they are let in again", async () => {
  const site = await openSite({ accounts: school });
  const browser = site.browser();
  await signIn(site, browser, ann);
  const { id } = accountIn(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }));
  // They have the page for the code open, and the code.
  const other = site.browser();
  const page = await other.submit(await other.open("/pakshi/sign-in"), "/pakshi/sign-in", {
    email: ann,
  });
  const code = await site.codeFor(ann);

  await site.ask("accounts.block", { id });
  expect(await site.currentId(visitorOf(browser))).toBeNull();
  await other.submit(page, "/pakshi/sign-in/code", { code });
  expect(await site.currentId(visitorOf(other))).toBeNull();
  expect(await comesIn(site, ann)).toBe(false);
  expect(await site.ask("accounts.get", { by: { id } })).toEqual({ ok: null });
  expect(await site.ask("accounts.add", { person: { email: ann }, invite: null })).toMatchObject({
    refused: { code: "not_allowed" },
  });
  // The clean-up forgets whoever didn't finish signing in.
  await site.tick();
  await site.deploy({ join: "anyone" });
  expect(await comesIn(site, ann)).toBe(false);

  await site.ask("accounts.unblock", { id });
  expect(await comesIn(site, ann)).toBe(true);
  expect(accountIn(await site.ask("accounts.get", { by: { email: ann } })).id).toBe(id);
});

it("blocks one account, lets no new one into its mailbox, and leaves those that are there", async () => {
  const site = await openSite({ accounts: { join: "anyone" } });
  const child = "ann+asha@school.example";
  for (const email of [ann, child, "j.doe@gmail.com"])
    expect(await comesIn(site, email)).toBe(true);
  const idOf = async (email: string) =>
    accountIn(await site.ask("accounts.get", { by: { email } })).id;
  const [id, childId, google] = [await idOf(ann), await idOf(child), await idOf("j.doe@gmail.com")];
  // Before anybody presses, the page says who else reads the mailbox.
  expect(await site.ask("accounts.open", { id: childId })).toMatchObject({
    ok: { sameMailbox: [{ id, email: ann }] },
  });

  for (const one of [childId, google]) await site.ask("accounts.block", { id: one });
  expect(await comesIn(site, ann)).toBe(true);
  for (const email of [child, "Ann+2@school.example", "jdoe@googlemail.com"])
    expect(await comesIn(site, email)).toBe(false);
  for (const email of ["anna@school.example", "a.nn@school.example"])
    expect(await comesIn(site, email)).toBe(true);

  // The block holds for this mailbox, so nobody gives them another one meanwhile.
  const { version = null } = accountIn(await site.ask("accounts.open", { id: childId }));
  expect(
    await site.ask("accounts.change_address", { id: childId, version, email: "a@home.example" }),
  ).toMatchObject({ refused: { code: "not_allowed" } });

  // Somebody decides that it is another child.
  const second = { person: { email: "ann+2@school.example" }, invite: null };
  expect(await site.ask("accounts.add", second)).toMatchObject({
    refused: { code: "not_allowed" },
  });
  await site.ask("accounts.add", { ...second, isSomebodyElse: true });
  expect([await comesIn(site, "ann+2@school.example"), await comesIn(site, child)]).toEqual([
    true,
    false,
  ]);
  await site.ask("accounts.unblock", { id: childId });
  expect(await comesIn(site, child)).toBe(true);
});

it("lets nobody change their own address to one that couldn't sign in", async () => {
  const site = await openSite({ accounts: school });
  const browser = site.browser();
  await signIn(site, browser, ann);
  const ask = async (email: string) =>
    browser.submit(await browser.open("/pakshi/account/email"), "/pakshi/account/email", { email });
  expect((await ask("ann@home.example")).html).toContain("Nobody can sign in here");
  expect((await ask("ann.rao@school.example")).html).toContain("Enter your code");
});
