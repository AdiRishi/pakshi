import { assert, expect, it } from "vitest";

import { connectApp, openStudio, refused, tokenOf } from "../studio.ts";

it("signs a removed owner out and cancels their outstanding invitations", async () => {
  const { owner, hire, openBrowser } = await openStudio();
  const { browser, email, id } = await hire("owner", "Jon");
  const friend = await browser.get("staff.invite", {
    email: "friend@else.example",
    role: "manager",
  });
  await owner.get("staff.remove", { id });
  expect(await browser.call("staff.me")).toEqual(refused("signed_out"));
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
      ok: { email: "mira@birds.example", role: { id: "editor" } },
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
  expect(await owner.call("staff.remove", { id })).toEqual(refused("condition"));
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
  const { owner, hire, openBrowser, ownersCode } = await openStudio({ sendsEmails: false });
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
});

it("notifies only current owners of the email address on a new owner link", async () => {
  const { hire, emails, linkFor } = await openStudio();
  await hire("owner", "Jon");
  await hire("manager", "Mira");
  const before = (await emails()).length;
  await linkFor("stranger@else.example");
  const sent = (await emails()).slice(before);
  expect(sent.map(({ to }) => to).toSorted()).toEqual(["jon@birds.example", "owner@birds.example"]);
  for (const notice of sent) expect(notice.text).toContain("stranger@else.example");
});

it("revokes Cloud links on departure and lets a new owner take over after the last one leaves", async () => {
  const { owner, hire, linkFor, openBrowser, removeOutside } = await openStudio();
  const mira = await hire("manager", "Mira");
  const jon = await hire("owner", "Jon");
  // Links that Jon has asked for on Pakshi Cloud, for himself and to get in as somebody else.
  const invitation = await linkFor("jon.private@home.example", jon.email);
  const reset = await linkFor("owner@birds.example", jon.email);
  const colleagues = await linkFor("new@birds.example", "ann@birds.example");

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
    await openBrowser().signIn("sign_in.read_invitation", { token: tokenOf(invitation) }),
  ).toEqual(refused("not_found"));
  expect(
    await openBrowser().signIn("sign_in.read_password_link", { token: tokenOf(reset) }),
  ).toEqual(refused("not_found"));
  expect(await mira.browser.get("staff.me")).toMatchObject({ name: "Mira" });

  expect(await removeOutside(["owner@birds.example"])).toMatchObject({ hasOwner: false });
  expect(await owner.call("staff.me")).toEqual(refused("signed_out"));
  const next = openBrowser();
  expect(await next.accept(colleagues, "Nia")).toEqual({ ok: null });
  expect((await next.get("staff.list")).members.map(({ name }) => name)).toContain("Nia");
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
