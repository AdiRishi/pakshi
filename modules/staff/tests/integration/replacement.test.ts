import { assert, expect, it } from "vitest";

import { connectApp, openStudio, refused, tokenOf } from "../studio.ts";

it("replaces a member at the same address with a new identity and reviewed access", async () => {
  const { owner, ownersCode, hire, openBrowser } = await openStudio();
  const { id, email, browser } = await hire("packer", "Ana");
  const grant = { target: null, role: "manager" };
  const directory = "sightings";
  await owner.get(
    "staff.save_assignments",
    {
      id,
      revision: (await owner.get("staff.assignments", { id })).revision,
      directory,
      assignments: [grant],
    },
    await ownersCode(),
  );
  const { revision, assignments } = await owner.get("staff.assignments", { id });
  const { url } = await owner.get(
    "staff.replace",
    {
      source: { kind: "member", id, email, role: "packer" },
      email: " Ana@birds.example ",
      role: "packer",
      revision,
      assignments,
    },
    await ownersCode(),
  );
  expect(await browser.call("staff.me")).toEqual(refused("signed_out"));
  const next = openBrowser();
  const password = "new and unrelated password";
  expect(
    await next.signIn("sign_in.accept_invitation", {
      token: tokenOf(url),
      name: "Ana",
      password,
      getsEmails: false,
    }),
  ).toEqual({ ok: null });
  expect(await openBrowser().start(email)).toEqual(refused("invalid"));
  expect(await openBrowser().start(email, password)).toEqual({ ok: { needsCode: false } });
  const member = await next.get("staff.me");
  expect(member.id).not.toBe(id);
  expect(member).toMatchObject({ email, role: { id: "packer" }, hasAuthenticator: false });
  expect((await owner.get("staff.assignments", { id: member.id })).assignments).toEqual([
    { directory, ...grant },
  ]);
  expect(await openBrowser().accept(url)).toEqual(refused("not_found"));
});

async function review(role = "packer", sendsEmails = true) {
  const studio = await openStudio({ sendsEmails });
  const member = await studio.hire(role, "Ana");
  const { id, email } = member;
  const { revision } = await studio.owner.get("staff.assignments", { id });
  const input = {
    source: { kind: "member", id, email, role },
    email: "ana@new.example",
    role,
    revision,
    assignments: [{ directory: "sightings", target: null, role: "manager" }],
  };
  return { ...studio, member, input };
}

it("requires another owner with an unused code even when replacing a non-owner", async () => {
  const { owner, member, input, ownersCode } = await review();
  expect(await member.browser.call("staff.replace", input)).toEqual(refused("not_allowed"));
  expect(await owner.call("staff.replace", input)).toEqual(refused("second_step"));
  const used = await ownersCode();
  const { id, email } = await owner.get("staff.me");
  const self = { ...input, source: { kind: "member", id, email, role: "owner" } };
  expect(await owner.call("staff.replace", self, used)).toEqual(refused("not_allowed"));
  expect(await owner.call("staff.replace", input, used)).toEqual(refused("second_step"));
  expect(await member.browser.get("staff.me")).toMatchObject({ id: member.id });
  expect((await owner.get("staff.list")).invitations).toEqual([]);
});

it("keeps the member and pending invitations intact when the recipient conflicts", async () => {
  const { owner, member, input, ownersCode, openBrowser } = await review();
  const pending = await owner.get("staff.invite", { email: input.email, role: "editor" });
  const replace = async (email: string) =>
    owner.call("staff.replace", { ...input, email }, await ownersCode());
  expect(await replace("invalid")).toEqual(refused("invalid"));
  expect(await replace("OWNER@birds.example")).toEqual(refused("duplicate"));
  expect(await replace(input.email)).toEqual(refused("duplicate"));
  expect(await member.browser.get("staff.me")).toMatchObject({ id: member.id });
  expect(await openBrowser().accept(pending.url)).toEqual({ ok: null });
});

it("validates the reviewed member and intended grants before taking access away", async () => {
  const { owner, member, input, ownersCode } = await review();
  const replace = async (changes: Partial<typeof input>) =>
    owner.call("staff.replace", { ...input, ...changes }, await ownersCode());
  expect(await replace({ source: { ...input.source, email: "other@birds.example" } })).toEqual(
    refused("condition"),
  );
  expect(await replace({ source: { ...input.source, role: "owner" } })).toEqual(
    refused("condition"),
  );
  expect(await replace({ role: "missing" })).toEqual(refused("not_found"));
  expect(await replace({ assignments: [...input.assignments, ...input.assignments] })).toEqual(
    refused("invalid"),
  );
  expect(
    await replace({ assignments: [{ directory: "sightings", target: null, role: "missing" }] }),
  ).toEqual(refused("not_found"));
  await owner.get(
    "staff.save_assignments",
    {
      id: member.id,
      directory: "sightings",
      revision: input.revision,
      assignments: [{ target: null, role: "editor" }],
    },
    await ownersCode(),
  );
  expect(await replace({})).toEqual(refused("condition"));
  expect(await member.browser.get("staff.me")).toMatchObject({ id: member.id });
  expect((await owner.get("staff.list")).invitations).toEqual([]);
});

it("revokes an owner's sessions, pending sign-in, password link and sent invitations without rewriting history", async () => {
  const { owner, member, input, ownersCode, openBrowser } = await review("owner", false);
  const { id, browser, email } = member;
  const sent = await browser.get("staff.invite", { email: "ben@birds.example", role: "packer" });
  const reset = await owner.get("staff.make_password_link", { id }, await ownersCode());
  const {
    recoveryCodes: [code],
  } = await connectApp(browser);
  assert.isDefined(code);
  const waiting = openBrowser();
  expect(await waiting.start(email)).toEqual({ ok: { needsCode: true } });
  const link = await owner.get("staff.replace", input, await ownersCode());
  expect(link.emailed).toBe(false);
  expect(await browser.call("staff.me")).toEqual(refused("signed_out"));
  expect(await waiting.signIn("sign_in.finish", { code })).toEqual(refused("signed_out"));
  expect(await openBrowser().start(email)).toEqual(refused("invalid"));
  expect(await openBrowser().accept(sent.url)).toEqual(refused("not_found"));
  expect(
    await openBrowser().signIn("sign_in.read_password_link", { token: tokenOf(reset.url) }),
  ).toEqual(refused("not_found"));
  const [invitation] = (await owner.get("staff.list")).invitations;
  assert.isDefined(invitation);
  const next = openBrowser();
  expect(await next.accept(link.url, "Ana")).toEqual({ ok: null });
  const joined = await next.get("staff.me");
  expect(joined).toMatchObject({
    email: input.email,
    role: { id: "owner" },
    hasAuthenticator: false,
  });
  const { items } = await owner.get("activity.list", { search: null, cursor: null });
  expect(
    items.find((item) => item.operation === "staff.invite" && item.by?.id === id),
  ).toMatchObject({ by: { name: "Ana" } });
  expect(items.find((item) => item.operation === "staff.replace")).toMatchObject({
    by: { name: "Olga" },
    thing: { id: invitation.id, name: input.email },
    changes: expect.arrayContaining([
      expect.objectContaining({ after: id }),
      expect.objectContaining({ after: "owner" }),
      expect.objectContaining({ label: "All sightings", after: "manager" }),
    ]),
  });
  expect(items.find((item) => item.operation === "sign_in.accept_invitation")).toMatchObject({
    by: null,
    thing: { id: joined.id },
    changes: expect.arrayContaining([expect.objectContaining({ after: invitation.id })]),
  });
  expect(JSON.stringify(items)).not.toContain(tokenOf(link.url));
});

it("requires a fresh review after a join and rotates the pending link once", async () => {
  const { owner, ownersCode, input, hire, openBrowser, emails } = await review();
  const first = await owner.get("staff.replace", input, await ownersCode());
  expect((await emails()).at(-1)).toMatchObject({
    to: input.email,
    text: expect.stringContaining(first.url),
  });
  const [pending] = (await owner.get("staff.list")).invitations;
  assert.isDefined(pending);
  expect(pending.isReplacement).toBe(true);
  const { id } = pending;
  const source = { kind: "invitation", id };
  const before = await owner.get("staff.assignments", { id });
  await hire("writer", "Ben");
  expect(await openBrowser().accept(first.url)).toEqual(refused("condition"));
  expect(await owner.call("staff.invite", { email: input.email, role: "writer" })).toEqual(
    refused("condition"),
  );
  expect(
    await owner.call(
      "staff.replace",
      { ...input, source, revision: before.revision },
      await ownersCode(),
    ),
  ).toEqual(refused("condition"));
  const { revision, assignments } = await owner.get("staff.assignments", { id });
  expect(assignments).toEqual(input.assignments);
  const reissue = { ...input, source, revision, assignments, role: "writer" };
  expect(await owner.call("staff.replace", reissue)).toEqual(refused("second_step"));
  const next = await owner.get("staff.replace", reissue, await ownersCode());
  expect(await owner.call("staff.replace", reissue, await ownersCode())).toEqual(
    refused("not_found"),
  );
  expect(await openBrowser().accept(first.url)).toEqual(refused("not_found"));
  const results = await Promise.all([
    openBrowser().accept(next.url),
    openBrowser().accept(next.url),
  ]);
  expect(results).toContainEqual({ ok: null });
  expect(results).toContainEqual(refused("not_found"));
  const accepted = (await owner.get("staff.list")).members.find((one) => one.email === input.email);
  assert.isDefined(accepted);
  expect(accepted.role.id).toBe("writer");
  expect((await owner.get("staff.assignments", { id: accepted.id })).assignments).toEqual(
    input.assignments,
  );
});

it("refuses a replacement after a release changes the branch role and lets the owner cancel", async () => {
  const { owner, ownersCode, input, openBrowser, site, release } = await review();
  const link = await owner.get("staff.replace", input, await ownersCode());
  await release({ ...site, roles: { manager: { label: "Manager", can: ["sightings.edit"] } } });
  expect(
    await openBrowser().signIn("sign_in.read_invitation", { token: tokenOf(link.url) }),
  ).toEqual(refused("condition"));
  expect(await openBrowser().accept(link.url)).toEqual(refused("condition"));
  const [pending] = (await owner.get("staff.list")).invitations;
  assert.isDefined(pending);
  await owner.get("staff.cancel_invitation", { id: pending.id });
  expect(await openBrowser().accept(link.url)).toEqual(refused("not_found"));
  expect((await owner.get("staff.list")).invitations).toEqual([]);
});

it("keeps the original replacement link if reissue would overwrite another invitation", async () => {
  const { owner, ownersCode, input, openBrowser } = await review();
  const link = await owner.get("staff.replace", input, await ownersCode());
  const [pending] = (await owner.get("staff.list")).invitations;
  assert.isDefined(pending);
  const { id } = pending;
  const { revision } = await owner.get("staff.assignments", { id });
  const email = "ben@birds.example";
  const other = await owner.get("staff.invite", { email, role: "writer" });
  const reissue = { ...input, source: { kind: "invitation", id }, revision, email };
  expect(await owner.call("staff.replace", reissue, await ownersCode())).toEqual(
    refused("condition"),
  );
  expect(await openBrowser().accept(link.url)).toEqual({ ok: null });
  expect(await openBrowser().accept(other.url)).toEqual({ ok: null });
});

it("ends a replacement invitation when its owner loses authority", async () => {
  const { owner, ownersCode, input, openBrowser, hire } = await review();
  const jon = await hire("owner", "Jon");
  const { id } = await owner.get("staff.me");
  const { revision } = await owner.get("staff.assignments", { id: input.source.id });
  const link = await owner.get("staff.replace", { ...input, revision }, await ownersCode());
  const {
    recoveryCodes: [code],
  } = await connectApp(jon.browser);
  assert.isDefined(code);
  await jon.browser.get("staff.change_role", { id, role: "writer" }, code);
  expect(await openBrowser().accept(link.url)).toEqual(refused("not_found"));
  expect((await jon.browser.get("staff.list")).invitations).toEqual([]);
});

it("expires the reviewed grants with the link and allows an ordinary invitation afterwards", async () => {
  const { owner, ownersCode, input, openBrowser, clock } = await review();
  const link = await owner.get("staff.replace", input, await ownersCode());
  clock.now = link.expiresAt;
  expect(await openBrowser().accept(link.url)).toEqual(refused("not_found"));
  const ordinary = await owner.get("staff.invite", { email: input.email, role: "packer" });
  const next = openBrowser();
  expect(await next.accept(ordinary.url)).toEqual({ ok: null });
  const { id } = await next.get("staff.me");
  expect((await owner.get("staff.assignments", { id })).assignments).toEqual([]);
});
