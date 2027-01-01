import { assert, expect, it } from "vitest";

import { beforeSetup, connectApp, openStudio, refused, tokenOf } from "../studio.ts";

it("requires a fresh owner code for each removal and leaves access intact on refusal", async () => {
  const { owner, ownersCode, hire } = await openStudio();
  const mira = await hire("manager", "Mira");
  const ravi = await hire("packer", "Ravi");
  expect(await owner.call("staff.remove", { id: mira.id })).toEqual(refused("second_step"));
  const code = await ownersCode();
  await owner.get("staff.remove", { id: mira.id }, code);

  expect(await owner.call("staff.remove", { id: ravi.id })).toMatchObject({
    refused: { code: "second_step", fields: ["code"] },
  });
  expect(await owner.call("staff.remove", { id: ravi.id }, code)).toEqual(refused("second_step"));
  expect(await ravi.browser.get("staff.me")).toMatchObject({ id: ravi.id });
});

it("signs a removed owner out and cancels their outstanding invitations", async () => {
  const { owner, ownersCode, hire, openBrowser } = await openStudio();
  const { browser, email, id } = await hire("owner", "Jon");
  const phone = openBrowser();
  expect(await phone.start(email)).toEqual({ ok: { needsCode: false } });
  const friend = await browser.get("staff.invite", {
    email: "friend@else.example",
    role: "manager",
  });
  await owner.get("staff.remove", { id }, await ownersCode());
  expect(await browser.call("staff.me")).toEqual(refused("signed_out"));
  expect(await phone.call("staff.me")).toEqual(refused("signed_out"));
  expect(await openBrowser().start(email)).toEqual(refused("invalid"));
  expect(await openBrowser().accept(friend.url)).toEqual(refused("not_found"));
});

it("lets only one browser join with the replacement invitation and its new role", async () => {
  const { owner, emails, openBrowser } = await openStudio();
  const invited = { email: "Mira@birds.example ", role: "manager" };
  const first = await owner.get("staff.invite", invited);
  const { url } = await owner.get("staff.invite", { email: "mira@birds.example", role: "editor" });
  expect((await emails()).at(-1)).toMatchObject({
    to: "mira@birds.example",
    text: expect.stringContaining(url),
  });
  expect(url).toMatch(/^https:\/\/studio\.example\/studio\/invitation#.+$/u);

  expect(await openBrowser().accept(first.url)).toEqual(refused("not_found"));
  const page = openBrowser();
  for (let load = 0; load < 2; load++)
    expect(await page.signIn("sign_in.read_invitation", { token: tokenOf(url) })).toMatchObject({
      ok: { email: "mira@birds.example", role: { id: "editor" }, setup: null },
    });
  const answers = await Promise.all([openBrowser().accept(url), openBrowser().accept(url)]);
  expect(answers).toContainEqual({ ok: null });
  expect(answers).toContainEqual(refused("not_found"));
  const { members, invitations } = await owner.get("staff.list");
  expect(members.filter(({ email }) => email === "mira@birds.example")).toMatchObject([
    { role: { id: "editor" } },
  ]);
  expect(invitations).toEqual([]);
});

it("reports undelivered invitations and password resets without exposing or resending links", async () => {
  const { owner, openBrowser, settle, queue } = await openStudio({ losesEmails: true });
  const invite = "mira@birds.example";
  const reset = "owner@birds.example";
  await owner.get("staff.invite", { email: invite, role: "editor" });
  expect(await openBrowser().signIn("sign_in.forgot_password", { email: reset })).toEqual({
    ok: null,
  });
  expect(queue.map(({ shown }) => shown)).toEqual(
    expect.arrayContaining([{ to: invite }, { to: reset }]),
  );
  await settle();
  const report = await owner.get("attention.list");
  for (const email of [invite, reset]) {
    const problem = report.find(({ title }) => title.includes(email));
    assert.isDefined(problem?.failedJobs);
    expect(problem.failedJobs.canRunAgain).toBe(false);
    expect(await owner.call("jobs.run_again", { ids: problem.failedJobs.ids })).toEqual(
      refused("not_found"),
    );
  }
  expect(JSON.stringify(report)).not.toContain("https://studio.example/");
});

const tutor = { label: "Tutor", can: ["sightings.edit"] } as const;
const invitedTutor = { email: "mira@birds.example", role: "tutor" };
const missingTutor = {
  section: "problem",
  title: expect.stringContaining("tutor"),
  opens: { place: "team" },
};

it("expires an invitation and clears its missing role warning after seven days", async () => {
  const { owner, openBrowser, release, site, clock } = await openStudio();
  await release({ ...site, roles: { tutor } });
  const { url } = await owner.get("staff.invite", invitedTutor);
  const day = 86_400_000;
  clock.now += 7 * day - 1;
  const read = () => openBrowser().signIn("sign_in.read_invitation", { token: tokenOf(url) });
  expect(await read()).toHaveProperty("ok");
  await release(site);
  expect(await owner.get("attention.list")).toMatchObject([{ ...missingTutor, count: 1 }]);
  clock.now += 1;
  expect(await owner.get("attention.list")).toEqual([]);
  expect(await read()).toEqual(refused("not_found"));
  expect(await openBrowser().accept(url)).toEqual(refused("not_found"));
});

it("shows owners which colleagues and invitations need another role until they fix each one", async () => {
  const { owner, ownersCode, hire, release, site, openBrowser } = await openStudio();
  await release({ ...site, roles: { tutor } });
  const ravi = await hire("tutor", "Ravi");
  const edit = () => ravi.browser.call("shop.write", { collection: "sightings" });
  expect(await edit()).toEqual({ ok: null });
  const { url } = await owner.get("staff.invite", invitedTutor);

  await release(site);
  expect(await edit()).toEqual(refused("not_allowed"));
  expect(await ravi.browser.get("attention.list")).toEqual([]);
  expect(await owner.get("attention.list")).toMatchObject([{ ...missingTutor, count: 2 }]);
  const { members, invitations } = await owner.get("staff.list");
  const missing = { id: "tutor", label: expect.stringMatching(/tutor.*unavailable/iu) };
  expect(members.find(({ id }) => id === ravi.id)?.role).toEqual(missing);
  expect(invitations).toMatchObject([{ email: invitedTutor.email, role: missing }]);

  await owner.get("staff.change_role", { id: ravi.id, role: "packer" }, await ownersCode());
  expect(await edit()).toEqual(refused("not_allowed"));
  expect(await ravi.browser.call("shop.pack")).toEqual({ ok: null });
  expect(await owner.get("attention.list")).toMatchObject([{ ...missingTutor, count: 1 }]);
  const other = await owner.get("staff.invite", { email: "anna@birds.example", role: "editor" });
  const [invitation] = invitations;
  assert.isDefined(invitation);
  await owner.get("staff.cancel_invitation", { id: invitation.id });
  expect(await owner.get("attention.list")).toEqual([]);
  expect(await openBrowser().accept(url)).toEqual(refused("not_found"));
  expect(await openBrowser().accept(other.url, "Anna")).toEqual({ ok: null });
  const replacement = await owner.get("staff.invite", {
    email: invitedTutor.email,
    role: "packer",
  });
  const mira = openBrowser();
  expect(await mira.accept(replacement.url)).toEqual({ ok: null });
  expect(await mira.call("shop.pack")).toEqual({ ok: null });
});

it("refuses an open invitation while its role is missing and honors it after rollback", async () => {
  const { owner, openBrowser, site, prepare, activate, release, clock } = await openStudio({
    sendsEmails: false,
  });
  const original = await prepare({ ...site, roles: { tutor } });
  await activate(original);
  const { url } = await owner.get("staff.invite", invitedTutor);
  const mira = openBrowser();
  const read = () => mira.signIn("sign_in.read_invitation", { token: tokenOf(url) });
  expect(await read()).toMatchObject({ ok: { role: { label: "Tutor" } } });

  await release(site);
  expect(await mira.accept(url)).toEqual(refused("condition"));
  expect(await read()).toEqual(refused("condition"));
  expect(await mira.call("staff.me")).toEqual(refused("signed_out"));
  expect(await owner.get("attention.list")).toMatchObject([{ ...missingTutor, count: 1 }]);

  clock.now += 60_000;
  await activate(original);
  expect(await owner.get("attention.list")).toEqual([]);
  expect(await mira.accept(url)).toEqual({ ok: null });
  expect(await mira.call("shop.write", { collection: "sightings" })).toEqual({ ok: null });
});

it("keeps a tutor invitation usable when an owner still supplies the role", async () => {
  const { owner, ownersCode, openBrowser, site, release } = await openStudio();
  await release({ ...site, roles: { tutor } });
  const { url } = await owner.get("staff.invite", invitedTutor);
  await owner.get(
    "staff.save_role",
    { id: "tutor", label: "Visiting tutor", can: ["sightings.read"] },
    await ownersCode(),
  );

  await release(site);
  expect(await owner.get("attention.list")).toEqual([]);
  const mira = openBrowser();
  expect(await mira.accept(url)).toEqual({ ok: null });
  expect(await mira.call("shop.write", { collection: "sightings" })).toEqual(
    refused("not_allowed"),
  );
  expect(await mira.get("staff.me")).toMatchObject({
    role: { id: "tutor", label: "Visiting tutor" },
    permissions: ["sightings.read"],
  });
});

it("keeps the last owner in charge until their successor accepts and can run the team", async () => {
  const { owner, openBrowser, ownersCode } = await openStudio();
  const { id } = await owner.get("staff.me");
  const successor = await owner.get(
    "staff.invite",
    { email: "jon@birds.example", role: "owner" },
    await ownersCode(),
  );
  const pending = await owner.get("staff.invite", { email: "ravi@birds.example", role: "packer" });
  const stepDown = async () =>
    owner.call("staff.change_role", { id, role: "editor" }, await ownersCode());
  expect(await owner.call("staff.remove", { id }, await ownersCode())).toEqual(
    refused("condition"),
  );
  expect(await stepDown()).toEqual(refused("condition"));
  const jon = openBrowser();
  expect(await jon.accept(successor.url, "Jon")).toEqual({ ok: null });
  const colleague = await jon.get("staff.invite", { email: "mira@birds.example", role: "writer" });

  expect(await stepDown()).toEqual({ ok: null });
  expect(await owner.call("staff.list")).toEqual(refused("not_allowed"));
  expect(await owner.call("shop.write", { collection: "walks" })).toEqual({ ok: null });
  expect(await openBrowser().accept(pending.url, "Ravi")).toEqual(refused("not_found"));
  expect(await openBrowser().accept(colleague.url)).toEqual({ ok: null });
  expect((await jon.get("staff.list")).members).toContainEqual(
    expect.objectContaining({ email: "mira@birds.example" }),
  );
});

it("allows only one of two owners to step down at the same time", async () => {
  const { owner, hire, ownersCode } = await openStudio();
  const { id } = await owner.get("staff.me");
  const jon = await hire("owner", "Jon");
  const app = await connectApp(jon.browser);
  const code = await ownersCode();
  const jonsCode = await app.read();
  const results = await Promise.all([
    owner.call("staff.change_role", { id, role: "editor" }, code),
    jon.browser.call("staff.change_role", { id: jon.id, role: "editor" }, jonsCode),
  ]);
  expect(results).toContainEqual({ ok: null });
  expect(results).toContainEqual(refused("condition"));
  const roles = [
    (await owner.get("staff.me")).role.id,
    (await jon.browser.get("staff.me")).role.id,
  ];
  expect(roles.toSorted()).toEqual(["editor", "owner"]);
});

it("withdraws packing rights immediately and keeps the role until its last member moves", async () => {
  const { owner, hire, ownersCode } = await openStudio();
  const role = { id: "weekend", label: "Weekend help", can: ["orders.fulfil"] };
  expect(await owner.call("staff.save_role", role)).toEqual(refused("second_step"));
  await owner.get("staff.save_role", role, await ownersCode());
  const { browser, id } = await hire("weekend", "Ravi");
  expect(await browser.call("shop.pack")).toEqual({ ok: null });
  expect(await browser.call("shop.open_order")).toMatchObject({ ok: { buyer: "Asha" } });

  await owner.get("staff.save_role", { ...role, can: ["orders.read"] }, await ownersCode());
  expect(await browser.call("shop.pack")).toEqual(refused("not_allowed"));
  expect(await browser.call("shop.open_order")).toMatchObject({ ok: { buyer: "Asha" } });

  expect(await owner.call("staff.delete_role", { id: role.id }, await ownersCode())).toEqual(
    refused("in_use"),
  );
  await owner.get("staff.change_role", { id, role: "packer" }, await ownersCode());
  expect(await browser.call("shop.pack")).toEqual({ ok: null });
  await owner.get("staff.delete_role", { id: role.id }, await ownersCode());
  expect((await owner.get("staff.roles")).roles.map(({ id }) => id)).not.toContain(role.id);

  const { items } = await owner.get("activity.list", { search: null, cursor: null });
  expect(items.find(({ operation }) => operation === "staff.save_role")).toMatchObject({
    by: { name: "Olga" },
    thing: { kind: "role", name: "Weekend help" },
    changes: [{ before: true, after: false }],
  });
  expect(items.find(({ operation }) => operation === "staff.change_role")).toMatchObject({
    by: { name: "Olga" },
    thing: { kind: "member", id, name: "Ravi" },
    changes: [{ before: "Weekend help", after: "Packer" }],
  });
});

it("reserves a tutor role until the owner cancels the last invitation", async () => {
  const { owner, ownersCode, openBrowser } = await openStudio();
  await owner.get("staff.save_role", { id: "tutor", ...tutor }, await ownersCode());
  const { url } = await owner.get("staff.invite", invitedTutor);
  const remove = async () => owner.call("staff.delete_role", { id: "tutor" }, await ownersCode());
  expect(await remove()).toEqual(refused("in_use"));
  const [invitation] = (await owner.get("staff.list")).invitations;
  assert.isDefined(invitation);
  await owner.get("staff.cancel_invitation", { id: invitation.id });
  expect(await openBrowser().accept(url)).toEqual(refused("not_found"));
  expect(await remove()).toEqual({ ok: null });
});

it("keeps a removed collection out of a role even when the collection returns", async () => {
  const { owner, ownersCode, hire, release, site } = await openStudio();
  const role = { id: "guide", label: "Guide", can: ["sightings.read", "orders.read"] };
  await owner.get("staff.save_role", role, await ownersCode());
  const { browser } = await hire("guide", "Ravi");
  const permissions = async () => (await browser.get("staff.me")).permissions;
  const { walks } = site.collections;
  assert.isDefined(walks);
  await release({ ...site, collections: { walks } });
  expect(await permissions()).toEqual(["orders.read"]);
  const lostIn = async () =>
    (await owner.get("staff.roles")).roles.find(({ id }) => id === role.id)?.lost;
  expect(await lostIn()).toEqual([expect.stringContaining("Sightings")]);
  expect(await owner.get("attention.list")).toMatchObject([
    { title: expect.stringContaining("Guide"), detail: expect.stringContaining("Sightings") },
  ]);

  await release(site);
  expect(await permissions()).toEqual(["orders.read"]);
  await owner.get("staff.save_role", { ...role, can: ["orders.read"] }, await ownersCode());
  expect(await lostIn()).toEqual([]);
  expect(await owner.get("attention.list")).toEqual([]);
});

it("reserves team management for owners and protects the owner role", async () => {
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

it("lets an owner issue a single-use password reset on a site without email", async () => {
  const { owner, hire, openBrowser, ownersCode, emails } = await openStudio({ sendsEmails: false });
  const { browser, email, id } = await hire("packer", "Ravi");
  const { url } = await owner.get("staff.make_password_link", { id }, await ownersCode());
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
  expect(await emails()).toEqual([]);
});

it("keeps first setup closed for existing staff and after the last owner leaves", async () => {
  const { hire, nominate, removeOutside } = await openStudio({ sendsEmails: false });
  const mira = await hire("manager", "Mira");
  expect(await nominate(mira.email)).toEqual({ status: "initialized" });
  expect(await nominate("owner@birds.example")).toEqual({ status: "initialized" });
  await removeOutside(["owner@birds.example", mira.email]);
  expect(await nominate("new@birds.example")).toEqual({ status: "initialized" });
});

it("requires the current invitation to replace a nomination and accepts it once", async () => {
  const { nominate, openBrowser } = await beforeSetup({ sendsEmails: false });
  const first = await nominate("olga@birds.example");
  assert(first.status === "handoff");
  expect(await nominate("olga@birds.example")).toEqual({
    status: "pending",
    id: first.id,
    expiresAt: first.expiresAt,
  });
  expect(await nominate("mira@birds.example")).toMatchObject({ status: "pending", id: first.id });
  const next = await nominate("mira@birds.example", first.id);
  assert(next.status === "handoff");
  await expect(nominate("jon@birds.example", first.id)).rejects.toMatchObject({
    code: "condition",
  });
  expect(await openBrowser().accept(first.url)).toEqual(refused("not_found"));
  const browsers = [openBrowser(), openBrowser()];
  expect(
    await openBrowser().signIn("sign_in.read_invitation", { token: tokenOf(next.url) }),
  ).toMatchObject({
    ok: { setup: { sendsEmails: false } },
  });
  const results = await Promise.all(browsers.map((browser) => browser.accept(next.url)));
  expect(results).toContainEqual({ ok: null });
  expect(results).toContainEqual(refused("not_found"));
  const winner = browsers.find((_, i) => results[i] && "ok" in results[i]);
  assert.isDefined(winner);
  expect((await winner.get("staff.list")).members).toMatchObject([
    { email: "mira@birds.example", role: { id: "owner" } },
  ]);
});

it("allows a fresh nomination after expiry or withdrawal", async () => {
  const { nominate, clock, openBrowser, removeOutside } = await beforeSetup({ sendsEmails: false });
  const first = await nominate("olga@birds.example");
  assert(first.status === "handoff");
  clock.now = first.expiresAt;
  expect(await openBrowser().accept(first.url)).toEqual(refused("not_found"));
  const second = await nominate("jon@birds.example");
  assert(second.status === "handoff");
  await removeOutside(["jon@birds.example"]);
  expect(await openBrowser().accept(second.url)).toEqual(refused("not_found"));
  expect(await nominate("mira@birds.example")).toMatchObject({ status: "handoff" });
});

it("sends only the nominee a setup link and invalidates it across ownership changes", async () => {
  const { nominate, emails, openBrowser, advance } = await beforeSetup();
  const email = "mira@birds.example";
  const sent = await nominate(email, null, 0);
  expect(sent).toMatchObject({ status: "queued" });
  expect(sent).not.toHaveProperty("url");
  const letters = await emails();
  expect(letters.map((one) => one.to)).toEqual([email]);
  const url = /https:\/\/studio\.example\/studio\/invitation#\S+/u.exec(
    letters[0]?.text ?? "",
  )?.[0];
  assert.isDefined(url);
  const browser = openBrowser();
  expect(await browser.signIn("sign_in.read_invitation", { token: tokenOf(url) })).toMatchObject({
    ok: { email, setup: { sendsEmails: true } },
  });
  await advance(1);
  await advance(2);
  await expect(advance(1)).rejects.toMatchObject({ code: "condition" });
  await expect(nominate(email, null, 0)).rejects.toMatchObject({ code: "condition" });
  expect(await browser.accept(url)).toEqual(refused("not_found"));
  expect(await nominate(email, null, 2)).toMatchObject({ status: "queued" });
  await advance(2);
  const replacement = /https:\/\/studio\.example\/studio\/invitation#\S+/u.exec(
    (await emails()).at(-1)?.text ?? "",
  )?.[0];
  assert.isDefined(replacement);
  expect(await browser.accept(replacement)).toEqual({ ok: null });
  await advance(3);
  expect(await browser.get("staff.me")).toMatchObject({ email, role: { id: "owner" } });
  expect(await nominate("next@birds.example", null, 3)).toEqual({ status: "initialized" });
});

it("queues one standalone invitation without handing the deployer its link", async () => {
  const { nominate, emails } = await beforeSetup();
  const email = "olga@birds.example";
  const first = await nominate(email);
  assert(first.status === "queued");
  expect(first).not.toHaveProperty("url");
  expect(await nominate(email)).toEqual({
    status: "pending",
    id: first.id,
    expiresAt: first.expiresAt,
  });
  expect((await emails()).map((letter) => letter.to)).toEqual([email]);
});

it("refuses a hosted nomination when the site cannot deliver email", async () => {
  const { nominate } = await beforeSetup({ sendsEmails: false });
  await expect(nominate("olga@birds.example", null, 0)).rejects.toMatchObject({
    code: "condition",
  });
});

it("ends the departing owner's sessions and reports possible aliases", async () => {
  const { owner, hire, openBrowser, removeOutside } = await openStudio();
  const mira = await hire("manager", "Mira");
  const jon = await hire("owner", "Jon");
  const invitation = await jon.browser.get("staff.invite", {
    email: "jon.private@home.example",
    role: "manager",
  });

  // He has also made himself an account with another address.
  const own = await jon.browser.get("staff.invite", {
    email: "j@home.example",
    role: "manager",
  });
  const second = openBrowser();
  expect(await second.accept(own.url, "J")).toEqual({ ok: null });

  // And a colleague reads the same mailbox.
  const shared = await owner.get("staff.invite", {
    email: "jon+desk@birds.example",
    role: "editor",
  });
  expect(await openBrowser().accept(shared.url, "Desk")).toEqual({ ok: null });

  expect(await removeOutside([" Jon@Birds.example", "nobody@birds.example"])).toEqual({
    removed: [jon.email],
    hasOwner: true,
    staying: [
      { email: "j@home.example", of: jon.email, why: "invited" },
      { email: "jon+desk@birds.example", of: jon.email, why: "mailbox" },
    ],
  });
  expect(await jon.browser.call("staff.me")).toEqual(refused("signed_out"));
  expect(
    await openBrowser().signIn("sign_in.read_invitation", { token: tokenOf(invitation.url) }),
  ).toEqual(refused("not_found"));
  expect(await mira.browser.get("staff.me")).toMatchObject({ name: "Mira" });

  expect(await removeOutside(["owner@birds.example"])).toMatchObject({ hasOwner: false });
  expect(await owner.call("staff.me")).toEqual(refused("signed_out"));
});

it("remembers the Studio language on each colleague's devices", async () => {
  const { owner, hire, openBrowser } = await openStudio();
  const mira = await hire("editor", "Mira");
  await mira.browser.get("staff.choose_language", { language: "fr" });
  const phone = openBrowser();
  await phone.start(mira.email);
  expect(await phone.get("staff.me")).toMatchObject({ name: "Mira", language: "fr" });
  expect(await owner.get("staff.me")).toMatchObject({ name: "Olga", language: "en" });
});

it("keeps an extension grant through a new label and retires it when the permission disappears", async () => {
  const { owner, ownersCode, hire, release, site } = await openStudio();
  const grant = "choir/bookings.approve";
  const install = (label: string) =>
    release({
      ...site,
      extensions: [{ id: "choir", permissions: { "bookings.approve": label } }],
    });
  await install("Approve bookings");
  const role = { id: "guide", label: "Guide", can: ["sightings.read", grant] };
  await owner.get("staff.save_role", role, await ownersCode());
  const { browser } = await hire(role.id, "Ravi");
  const permissions = async () => (await browser.get("staff.me")).permissions;
  await install("Approve rehearsals");
  expect(await permissions()).toContain(grant);
  expect((await owner.get("staff.roles")).permissions).toContainEqual({
    name: grant,
    label: "Approve rehearsals",
    comesWith: [],
  });
  await release(site);
  expect(await permissions()).toEqual(["sightings.read"]);
  expect((await owner.get("staff.roles")).roles.find(({ id }) => id === role.id)?.lost).toEqual([
    grant,
  ]);
  await install("Approve rehearsals");
  expect(await permissions()).toEqual(["sightings.read"]);
});

it("requires a code to approve access and refuses a review without record evidence", async () => {
  const { owner, site, prepare } = await openStudio();
  const release = await prepare({ ...site, collections: {} });
  expect(await owner.call("staff.scope_review", { release })).toEqual(refused("condition"));
  expect(await owner.call("staff.approve_scope", { release, revision: "old" })).toEqual(
    refused("second_step"),
  );
});

it("accepts only one competing All save and refuses a stale choice after a role edit", async () => {
  const { owner, ownersCode, hire } = await openStudio();
  const { id } = await hire("packer", "Ana");
  const list = () => owner.get("staff.assignments", { id });
  const beforeJoin = await list();
  const jon = await hire("owner", "Jon");
  const { revision } = await list();
  expect(revision).not.toBe(beforeJoin.revision);
  const app = await connectApp(jon.browser);
  const save = (role: string, seen: string, code: string, admin = owner) =>
    admin.call(
      "staff.save_assignments",
      { id, directory: "sightings", revision: seen, assignments: [{ target: null, role }] },
      code,
    );
  const first = await ownersCode();
  const second = await app.read();
  const results = await Promise.all([
    save("writer", revision, first),
    save("editor", revision, second, jon.browser),
  ]);
  expect(results).toContainEqual({ ok: null });
  expect(results).toContainEqual(refused("condition"));
  const saved = await list();
  expect(saved.assignments).toHaveLength(1);
  await owner.get(
    "staff.save_role",
    { id: "writer", label: "Writer", can: ["sightings.read"] },
    await ownersCode(),
  );
  expect(await save("writer", saved.revision, await ownersCode())).toEqual(refused("condition"));
  expect(await save("unknown", (await list()).revision, await ownersCode())).toEqual(
    refused("not_found"),
  );
  expect((await list()).assignments).toEqual(saved.assignments);
});

it("retires a missing site role and invalidates open assignment edits even after rollback", async () => {
  const { owner, ownersCode, site, release, hire } = await openStudio();
  const { id } = await hire("packer", "Ana");
  const withTutor = { ...site, roles: { tutor } };
  await release(withTutor);
  const list = () => owner.get("staff.assignments", { id });
  const grant = { id, directory: "sightings", assignments: [{ target: null, role: "tutor" }] };
  await owner.get(
    "staff.save_assignments",
    { ...grant, revision: (await list()).revision },
    await ownersCode(),
  );
  const { revision } = await list();
  await release(site);
  await release(withTutor);
  expect((await list()).assignments).toEqual([]);
  expect(
    await owner.call("staff.save_assignments", { ...grant, revision }, await ownersCode()),
  ).toEqual(refused("condition"));
});

it.for(["team", "hosting"])(
  "releases assignment-only roles on removal by %s and starts a rehire empty",
  async (path) => {
    const { owner, ownersCode, hire, removeOutside } = await openStudio();
    const { id, email } = await hire("packer", "Ana");
    await owner.get("staff.save_role", { id: "tutor", ...tutor }, await ownersCode());
    const list = (person: string) => owner.get("staff.assignments", { id: person });
    const grant = {
      id,
      directory: "sightings",
      revision: (await list(id)).revision,
      assignments: [{ target: null, role: "tutor" }],
    };
    await owner.get("staff.save_assignments", grant, await ownersCode());
    expect((await owner.get("staff.roles")).roles.find((role) => role.id === "tutor")?.people).toBe(
      1,
    );
    const drop = async () => owner.call("staff.delete_role", { id: "tutor" }, await ownersCode());
    expect(await drop()).toEqual(refused("in_use"));
    if (path === "team") await owner.get("staff.remove", { id }, await ownersCode());
    else await removeOutside([email]);
    expect(await drop()).toEqual({ ok: null });
    const again = await hire("packer", "Ana");
    expect(again.id).not.toBe(id);
    expect((await list(again.id)).assignments).toEqual([]);
    expect(await owner.call("staff.assignments", { id })).toEqual(refused("not_found"));
  },
);
