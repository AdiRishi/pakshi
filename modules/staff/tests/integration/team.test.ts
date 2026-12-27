import { assert, expect, it, vi } from "vitest";

import type { team } from "../../src/contract/index.ts";
import { connectApp, openStudio, tokenOf } from "../studio.ts";

const refused = (code: string) => ({ refused: expect.objectContaining({ code }) });

it("ends everything that a removed colleague had", async () => {
  const { owner, hire, openBrowser } = await openStudio();
  const { browser, email, id } = await hire("owner", "Jon");
  const friend = await browser.get<{ url: string }>("staff.invite", {
    email: "friend@else.example",
    role: "manager",
  });
  await owner.get("staff.remove", { id });
  expect(await browser.call("staff.me")).toEqual(refused("signed_out"));
  expect(await openBrowser().start(email)).toEqual(refused("invalid"));
  expect(await openBrowser().accept(friend.url)).toEqual(refused("not_found"));
});

it("opens an invitation again after a reload, and accepts it once", async () => {
  const { owner, emails, openBrowser } = await openStudio();
  const invited = { email: "Mira@birds.example ", role: "editor" };
  const first = await owner.get<{ url: string }>("staff.invite", invited);
  const { url } = await owner.get<{ url: string }>("staff.invite", invited);
  expect((await emails()).at(-1)).toMatchObject({
    to: "mira@birds.example",
    text: expect.stringContaining(url),
  });
  // Nothing after `#` leaves the browser, so no log and no other site gets the secret.
  expect(url).toMatch(/^https:\/\/studio\.example\/studio\/invitation#[\da-f]{64}$/u);

  expect(await openBrowser().accept(first.url)).toEqual(refused("not_found"));
  const page = openBrowser();
  for (let load = 0; load < 2; load++)
    expect(await page.signIn("sign_in.read_invitation", { token: tokenOf(url) })).toEqual({
      ok: { email: "mira@birds.example", role: { id: "editor", label: "Editor" } },
    });
  const answers = await Promise.all([openBrowser().accept(url), openBrowser().accept(url)]);
  expect(answers).toHaveLength(2);
  expect(answers).toContainEqual({ ok: null });
  expect(answers).toContainEqual(refused("not_found"));
});

it("keeps the links of emails that failed out of the database", async () => {
  const { owner, openBrowser, settle, rows } = await openStudio({ losesEmails: true });
  await owner.get("staff.invite", { email: "mira@birds.example", role: "editor" });
  await openBrowser().signIn("sign_in.forgot_password", { email: "owner@birds.example" });
  await settle();
  const failed = await rows("SELECT payload FROM pakshi_jobs_failed ORDER BY payload");
  expect(failed.map(({ payload }) => payload)).toEqual([
    '{"to":"mira@birds.example"}',
    '{"to":"owner@birds.example"}',
  ]);
});

const tutor = { label: "Tutor", can: ["sightings.edit"] } as const;
const invitedTutor = { email: "mira@birds.example", role: "tutor" };
const missingTutor = {
  section: "problem",
  title: expect.stringContaining("tutor"),
  opens: { place: "team" },
};

it("expires an invitation and clears its missing role warning after seven days", async () => {
  const { owner, openBrowser, release, site } = await openStudio();
  await release({ ...site, roles: { tutor } });
  const { url } = await owner.get<{ url: string }>("staff.invite", invitedTutor);
  const day = 86_400_000;
  vi.setSystemTime(Date.now() + 7 * day - 60_000);
  const read = () => openBrowser().signIn("sign_in.read_invitation", { token: tokenOf(url) });
  expect(await read()).toHaveProperty("ok");
  await release(site);
  expect(await owner.get("attention.list")).toMatchObject([{ ...missingTutor, count: 1 }]);
  vi.setSystemTime(Date.now() + 120_000);
  expect(await owner.get("attention.list")).toEqual([]);
  expect(await read()).toEqual(refused("not_found"));
  expect(await openBrowser().accept(url)).toEqual(refused("not_found"));
});

it("shows owners which colleagues and invitations need another role until they fix each one", async () => {
  const { owner, ownersCode, hire, release, site, openBrowser } = await openStudio();
  await release({ ...site, roles: { tutor } });
  const ravi = await hire("tutor", "Ravi");
  const { url } = await owner.get<{ url: string }>("staff.invite", invitedTutor);

  await release(site);
  expect(await ravi.browser.get("staff.me")).toMatchObject({ permissions: [] });
  expect(await ravi.browser.get("attention.list")).toEqual([]);
  expect(await owner.get("attention.list")).toMatchObject([{ ...missingTutor, count: 2 }]);
  const { members, invitations } =
    await owner.get<typeof team.operations.list.output.Type>("staff.list");
  const missing = { id: "tutor", label: expect.stringMatching(/tutor.*unavailable/iu) };
  expect(members.find(({ id }) => id === ravi.id)?.role).toEqual(missing);
  expect(invitations).toMatchObject([{ email: invitedTutor.email, role: missing }]);

  await owner.get("staff.change_role", { id: ravi.id, role: "packer" }, await ownersCode());
  expect(await ravi.browser.call("shop.pack")).toEqual({ ok: null });
  expect(await owner.get("attention.list")).toMatchObject([{ ...missingTutor, count: 1 }]);
  const [invitation] = invitations;
  assert.isDefined(invitation);
  await owner.get("staff.cancel_invitation", { id: invitation.id });
  expect(await owner.get("attention.list")).toEqual([]);
  expect(await openBrowser().accept(url)).toEqual(refused("not_found"));
  const replacement = await owner.get<{ url: string }>("staff.invite", {
    email: invitedTutor.email,
    role: "packer",
  });
  const mira = openBrowser();
  await mira.accept(replacement.url);
  expect(await mira.call("shop.pack")).toEqual({ ok: null });
});

it("refuses an open invitation while its role is missing and honors it after rollback", async () => {
  const { owner, openBrowser, site, prepare, activate, release } = await openStudio({
    sendsEmails: false,
  });
  const original = await prepare({ ...site, roles: { tutor } });
  await activate(original);
  const { url } = await owner.get<{ url: string }>("staff.invite", invitedTutor);
  const mira = openBrowser();
  const read = () => mira.signIn("sign_in.read_invitation", { token: tokenOf(url) });
  expect(await read()).toMatchObject({ ok: { role: { label: "Tutor" } } });

  await release(site);
  expect(await mira.accept(url)).toEqual(refused("condition"));
  expect(await read()).toEqual(refused("condition"));
  expect(await mira.call("staff.me")).toEqual(refused("signed_out"));
  expect(await owner.get("attention.list")).toMatchObject([{ ...missingTutor, count: 1 }]);

  vi.setSystemTime(Date.now() + 60_000);
  await activate(original);
  expect(await owner.get("attention.list")).toEqual([]);
  expect(await mira.accept(url)).toEqual({ ok: null });
  expect(await mira.call("shop.write", { collection: "sightings" })).toEqual({ ok: null });
});

it("keeps a tutor invitation usable when an owner still supplies the role", async () => {
  const { owner, ownersCode, openBrowser, site, release } = await openStudio();
  await release({ ...site, roles: { tutor } });
  const { url } = await owner.get<{ url: string }>("staff.invite", invitedTutor);
  await owner.get(
    "staff.save_role",
    { id: "tutor", label: "Visiting tutor", can: ["sightings.read"] },
    await ownersCode(),
  );

  await release(site);
  expect(await owner.get("attention.list")).toEqual([]);
  const mira = openBrowser();
  await mira.accept(url);
  expect(await mira.get("staff.me")).toMatchObject({
    role: { id: "tutor", label: "Visiting tutor" },
    permissions: ["sightings.read"],
  });
});

it("always keeps an owner, also when two owners give up at the same moment", async () => {
  const { owner, hire, ownersCode } = await openStudio();
  const { id } = await owner.get<{ id: string }>("staff.me");
  const giveUp = { id, role: "editor" };
  expect(await owner.call("staff.remove", { id })).toEqual(refused("condition"));
  expect(await owner.call("staff.change_role", giveUp, await ownersCode())).toEqual(
    refused("condition"),
  );
  const jon = await hire("owner", "Jon");
  const jonsApp = await connectApp(jon.browser);
  const code = await ownersCode();
  const jonsCode = await jonsApp();
  await Promise.all([
    owner.call("staff.change_role", giveUp, code),
    jon.browser.call("staff.change_role", { id: jon.id, role: "editor" }, jonsCode),
  ]);
  const people = [
    await owner.get<{ role: { id: string } }>("staff.me"),
    await jon.browser.get<{ role: { id: string } }>("staff.me"),
  ];
  expect(people.filter(({ role }) => role.id === "owner")).toHaveLength(1);
});

it("lets an owner compose a role, which counts at once for everybody who has it", async () => {
  const { owner, hire, ownersCode } = await openStudio();
  const role = { id: "weekend", label: "Weekend help", can: ["orders.fulfil"] };
  expect(await owner.call("staff.save_role", role)).toEqual(refused("second_step"));
  await owner.get("staff.save_role", role, await ownersCode());
  const { browser, id } = await hire("weekend", "Ravi");
  // To pack an order they have to see it.
  expect(await browser.get("staff.me")).toMatchObject({
    role: { id: "weekend", label: "Weekend help" },
    permissions: ["orders.fulfil", "orders.read"],
  });
  expect(await browser.call("shop.pack")).toEqual({ ok: null });

  await owner.get("staff.save_role", { ...role, can: ["orders.read"] }, await ownersCode());
  expect(await browser.call("shop.pack")).toEqual(refused("not_allowed"));

  expect(await owner.call("staff.delete_role", { id: role.id }, await ownersCode())).toEqual(
    refused("in_use"),
  );
  await owner.get("staff.change_role", { id, role: "packer" }, await ownersCode());
  await owner.get("staff.delete_role", { id: role.id }, await ownersCode());

  const { items } = await owner.get<{ items: object[] }>("activity.list", {
    search: null,
    cursor: null,
  });
  expect(items).toMatchObject([
    { operation: "staff.delete_role", thing: { kind: "role", name: "Weekend help" } },
    {
      operation: "staff.change_role",
      by: { name: "Olga" },
      thing: { kind: "member", name: "Ravi" },
      changes: [{ label: "Role", before: "Weekend help", after: "Packer" }],
    },
    {
      operation: "staff.save_role",
      changes: [{ label: "Pack and send orders", before: true, after: false }],
    },
    { operation: "shop.pack", by: { name: "Ravi" }, thing: null },
    { operation: "staff.invite", thing: { name: "ravi@birds.example" } },
    { operation: "staff.save_role", changes: [] },
    { operation: "staff.confirm_authenticator" },
    // Somebody at the command line let the first owner in.
    { operation: "staff.link_for_owner", by: null, thing: { name: "owner@birds.example" } },
  ]);
  const { roles } = await owner.get<{ roles: { id: string }[] }>("staff.roles");
  expect(roles.map((one) => one.id)).toEqual([
    "owner",
    "manager",
    "packer",
    "editor",
    "writer",
    "bookkeeper",
  ]);
});

it("takes a collection that leaves out of the roles for good, and tells the owner", async () => {
  const { owner, ownersCode, hire, release, site } = await openStudio();
  const role = { id: "guide", label: "Guide", can: ["sightings.read", "orders.read"] };
  await owner.get("staff.save_role", role, await ownersCode());
  const { browser } = await hire("guide", "Ravi");
  const permissions = async () =>
    (await browser.get<{ permissions: string[] }>("staff.me")).permissions;
  const { sightings, ...others } = site.collections;
  await release({ ...site, collections: others });
  expect(await permissions()).toEqual(["orders.read"]);
  const lostIn = async () =>
    (await owner.get<{ roles: { id: string; lost: string[] }[] }>("staff.roles")).roles.find(
      ({ id }) => id === role.id,
    )?.lost;
  expect(await lostIn()).toEqual(["See Sightings"]);
  expect(await owner.get("attention.list")).toMatchObject([
    { title: expect.stringContaining("Guide"), detail: expect.stringContaining("Sightings") },
  ]);

  // Another collection with the same name, or the earlier release again.
  await release({ ...site, collections: { ...others, sightings: sightings! } });
  expect(await permissions()).toEqual(["orders.read"]);
  await owner.get("staff.save_role", { ...role, can: ["orders.read"] }, await ownersCode());
  expect(await lostIn()).toEqual([]);
  expect(await owner.get("attention.list")).toEqual([]);
});

it("gives nobody the team through a role, and changes nothing about an owner", async () => {
  const { owner, ownersCode } = await openStudio();
  const save = async (role: { id: string; can: string[] }) =>
    owner.call("staff.save_role", { label: "Helper", ...role }, await ownersCode());
  expect(await save({ id: "helper", can: ["staff.edit"] })).toEqual(refused("invalid"));
  expect(await save({ id: "helper", can: [] })).toEqual(refused("invalid"));
  expect(await save({ id: "owner", can: ["orders.read"] })).toEqual(refused("invalid"));
  expect(await owner.call("staff.delete_role", { id: "owner" }, await ownersCode())).toEqual(
    refused("invalid"),
  );
});

it("lets an owner help a colleague on a site that sends no emails", async () => {
  const { owner, hire, openBrowser, ownersCode } = await openStudio({ sendsEmails: false });
  const { browser, email, id } = await hire("packer", "Ravi");
  const { url } = await owner.get<{ url: string }>(
    "staff.make_password_link",
    { id },
    await ownersCode(),
  );
  const token = tokenOf(url);
  const next = "a new and longer password";
  const fresh = openBrowser();
  expect(await fresh.signIn("sign_in.set_password", { token, password: next })).toEqual({
    ok: { needsCode: false },
  });
  expect(await fresh.get("staff.me")).toMatchObject({ email });
  expect(await browser.call("staff.me")).toEqual(refused("signed_out"));
  expect(await fresh.signIn("sign_in.set_password", { token, password: next })).toEqual(
    refused("not_found"),
  );
});

it("tells every owner when somebody makes another link for one", async () => {
  const { hire, emails, linkFor } = await openStudio();
  await hire("owner", "Jon");
  await hire("manager", "Mira");
  const before = (await emails()).length;
  await linkFor("stranger@else.example");
  const sent = (await emails()).slice(before);
  expect(sent.map(({ to }) => to).toSorted()).toEqual(["jon@birds.example", "owner@birds.example"]);
  expect(sent[0]?.text).toContain("stranger@else.example becomes an owner");
});

it("leaves no way in to people who are removed from outside, also when the last owner is one", async () => {
  const { owner, hire, linkFor, openBrowser, removeOutside } = await openStudio();
  const mira = await hire("manager", "Mira");
  const jon = await hire("owner", "Jon");
  // Links that Jon has asked for on Pakshi Cloud, for himself and to get in as somebody else.
  const links = [
    await linkFor("jon.private@home.example", jon.email),
    await linkFor("owner@birds.example", jon.email),
  ];
  const colleagues = await linkFor("new@birds.example", "ann@birds.example");

  // He has also made himself an account with another address.
  const own = await jon.browser.get<{ url: string }>("staff.invite", {
    email: "j@home.example",
    role: "manager",
  });
  const second = openBrowser();
  await second.accept(own.url, "J");

  // And a colleague reads the same mailbox.
  const shared = await owner.get<{ url: string }>("staff.invite", {
    email: "jon+desk@birds.example",
    role: "editor",
  });
  await openBrowser().accept(shared.url, "Desk");

  expect(await removeOutside([" Jon@Birds.example", "nobody@birds.example"])).toEqual({
    removed: [jon.email],
    hasOwner: true,
    staying: [
      { email: "j@home.example", of: jon.email, why: "invited" },
      { email: "jon+desk@birds.example", of: jon.email, why: "mailbox" },
    ],
  });
  expect(await jon.browser.call("staff.me")).toEqual(refused("signed_out"));
  for (const link of links) {
    const [, token = ""] = link.split("#");
    const read = link.includes("invitation") ? "read_invitation" : "read_password_link";
    expect(await openBrowser().signIn(`sign_in.${read}`, { token })).toEqual(refused("not_found"));
  }
  expect(await mira.browser.get("staff.me")).toMatchObject({ name: "Mira" });

  expect(await removeOutside(["owner@birds.example"])).toMatchObject({ hasOwner: false });
  expect(await owner.call("staff.me")).toEqual(refused("signed_out"));
  const next = openBrowser();
  await next.accept(colleagues, "Nia");
  expect(await next.get("staff.me")).toMatchObject({ role: { id: "owner" } });
});

it("remembers for each person which language they want Studio in", async () => {
  const { owner, hire, openBrowser } = await openStudio();
  const mira = await hire("editor", "Mira");
  await mira.browser.get("staff.choose_language", { language: "fr" });
  const phone = openBrowser();
  await phone.start(mira.email);
  expect(await phone.get("staff.me")).toMatchObject({ name: "Mira", language: "fr" });
  expect(await owner.get("staff.me")).toMatchObject({ name: "Olga", language: "en" });
});
