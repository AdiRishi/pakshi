import { isNotFound } from "@tanstack/react-router";
import { expect, it } from "vitest";

import { readDeeds } from "../../src/pages/installation";
import {
  chooseAdministrator,
  saveSitePermissions,
  openOrganization,
  openSiteGrants,
  takeOut,
} from "../../src/pages/people";
import { moveToOrganization, takeSite } from "../../src/pages/site";
import { createSite } from "../../src/pages/sites";
import { site } from "../../src/site";
import {
  invite as createOwner,
  type Invited,
  join,
  local,
  openInstallation,
  reviewOffer,
} from "../cloud";

const { visitor: operator } = await openInstallation();

const invite = (name: string) => createOwner(name, []);

async function membershipOf({ visitor, organizationId: id }: Invited, account: string) {
  const { members } = await visitor.run(() => openOrganization({ id }));
  const membership = members.find(({ accountId }) => accountId === account);
  expect.assert(membership);
  return membership.id;
}

const open = ({ visitor, params }: Invited) =>
  visitor.run(() => openSiteGrants({ name: params.project }));

it("starts with no grants and lets an owner choose one permission on just one site", async () => {
  const owner = await invite("garden");
  const { visitor, organizationId: organization } = owner;
  const member = await join(owner, "gardener@example.com", "member");
  const membershipId = await membershipOf(owner, member.id);
  const { projectId, ownership, grants } = await open(owner);
  expect(grants).toEqual([]);
  const name = "orchard-site";
  expect(
    await visitor.run(() => createSite({ name, organization, visitors: "asia" })),
  ).toMatchObject({ ok: true });
  expect(
    await visitor.run(() =>
      saveSitePermissions({
        projectId,
        ownership,
        membershipId,
        changes: [{ permission: "previews.create" }],
      }),
    ),
  ).toMatchObject({ ok: true });
  expect((await open(owner)).grants).toMatchObject([
    { membershipId, permission: "previews.create" },
  ]);
  expect((await visitor.run(() => openSiteGrants({ name }))).grants).toEqual([]);
});

it("keeps earlier changes and stops at a permission that belongs to another member", async () => {
  const owner = await invite("hills");
  const member = await join(owner, "guide@example.com", "member");
  const membershipId = await membershipOf(owner, member.id);
  const { projectId, ownership } = await open(owner);
  const mine = await membershipOf(owner, owner.accountId);
  const { visitor } = owner;
  await visitor.run(() =>
    saveSitePermissions({
      projectId,
      ownership,
      membershipId: mine,
      changes: [{ permission: "source.read" }],
    }),
  );
  const [grant] = (await open(owner)).grants;
  expect.assert(grant);
  const answer = await visitor.run(() =>
    saveSitePermissions({
      projectId,
      ownership,
      membershipId,
      changes: [
        { permission: "site.read" },
        { permission: "source.read", grantId: grant.id },
        { permission: "releases.deploy" },
      ],
    }),
  );
  expect(answer).toMatchObject({
    ok: false,
    code: "refused",
    message: expect.stringContaining("Download the source code"),
  });
  const { grants } = await open(owner);
  expect(grants).toHaveLength(2);
  expect(grants).toContainEqual(grant);
  expect(grants).toContainEqual(expect.objectContaining({ membershipId, permission: "site.read" }));
});

it("keeps grant administration with accepted owners, including owners who are also operators", async () => {
  const owner = await invite("press");
  const member = await join(owner, "writer@example.com", "member");
  const outsider = await invite("library");
  const { projectId, ownership } = await open(owner);
  const membershipId = await membershipOf(owner, member.id);
  const give = (visitor: Invited["visitor"]) =>
    visitor.run(() =>
      saveSitePermissions({
        projectId,
        ownership,
        membershipId,
        changes: [{ permission: "releases.deploy" }],
      }),
    );
  expect(
    await owner.visitor.run(() =>
      saveSitePermissions({
        projectId,
        ownership,
        membershipId,
        changes: [{ permission: "site.read" }],
      }),
    ),
  ).toMatchObject({ ok: true });
  const [grant] = (await open(owner)).grants;
  expect.assert(grant);
  for (const visitor of [member.visitor, outsider.visitor, operator]) {
    await expect(visitor.run(() => openSiteGrants({ name: "press-site" }))).rejects.toSatisfy(
      isNotFound,
    );
    expect(await give(visitor)).toMatchObject({ ok: false, code: "refused" });
    expect(
      await visitor.run(() =>
        saveSitePermissions({
          projectId,
          ownership,
          membershipId,
          changes: [{ permission: grant.permission, grantId: grant.id }],
        }),
      ),
    ).toMatchObject({ ok: false, code: "refused" });
  }
  expect((await open(owner)).grants).toEqual([grant]);
  expect(
    await operator.run(() => chooseAdministrator({ id: owner.accountId, isOne: true })),
  ).toMatchObject({ ok: true });
  expect(await give(owner.visitor)).toMatchObject({ ok: true });
  expect((await open(owner)).grants).toHaveLength(2);
});

it("rejects a membership from a different organization even for an owner of both", async () => {
  const art = await invite("art");
  const books = await invite("books");
  await join(books, "art@example.com", "owner");
  const { projectId, ownership } = await open(art);
  const membershipId = await membershipOf(books, art.accountId);
  expect(
    await art.visitor.run(() =>
      saveSitePermissions({
        projectId,
        ownership,
        membershipId,
        changes: [{ permission: "source.read" }],
      }),
    ),
  ).toMatchObject({ ok: false, code: "refused" });
  expect((await open(art)).grants).toEqual([]);
});

it("records one concurrent grant and never revokes a replacement with a stale request", async () => {
  const owner = await invite("park");
  const { visitor, organizationId: organization } = owner;
  const membershipId = await membershipOf(owner, owner.accountId);
  const { projectId, ownership } = await open(owner);
  const give = () =>
    visitor.run(() =>
      saveSitePermissions({
        projectId,
        ownership,
        membershipId,
        changes: [{ permission: "site.read" }],
      }),
    );
  const attempts = await Promise.all([give(), give()]);
  expect(attempts.filter(({ ok }) => ok)).toHaveLength(1);
  const [first] = (await open(owner)).grants;
  expect.assert(first);
  const revoke = () =>
    visitor.run(() =>
      saveSitePermissions({
        projectId,
        ownership,
        membershipId,
        changes: [{ permission: first.permission, grantId: first.id }],
      }),
    );
  expect(await revoke()).toMatchObject({ ok: true });
  expect((await open(owner)).grants).toEqual([]);
  expect(await give()).toMatchObject({ ok: true });
  expect(await revoke()).toMatchObject({ ok: false, code: "refused" });
  expect((await open(owner)).grants).toMatchObject([{ membershipId, permission: "site.read" }]);
  const { items } = await operator.run(() => readDeeds({ organization, area: "access" }));
  expect(items.filter(({ what }) => what === "permission.granted")).toHaveLength(2);
  expect(items).toContainEqual(
    expect.objectContaining({
      what: "permission.revoked",
      by: "park@example.com",
      project: "park-site",
      about: "park@example.com, site.read",
    }),
  );
});

it("ends grants when a member leaves, even if a second grant races with removal and they rejoin", async () => {
  const owner = await invite("museum");
  const { visitor, organizationId: organization } = owner;
  const email = "guide@example.com";
  const member = await join(owner, email, "member");
  const membershipId = await membershipOf(owner, member.id);
  const { projectId, ownership } = await open(owner);
  const target = { projectId, ownership, membershipId };
  expect(
    await visitor.run(() =>
      saveSitePermissions({ ...target, changes: [{ permission: "site.read" }] }),
    ),
  ).toMatchObject({ ok: true });
  const give = () =>
    visitor.run(() => saveSitePermissions({ ...target, changes: [{ permission: "data.export" }] }));
  const [left] = await Promise.all([
    member.visitor.run(() => takeOut({ organization, id: membershipId })),
    give(),
  ]);
  expect(left).toMatchObject({ ok: true });
  expect((await open(owner)).grants).toEqual([]);
  await join(owner, email, "member");
  expect(await give()).toMatchObject({ ok: false, code: "refused" });
  expect((await open(owner)).grants).toEqual([]);
});

it("ends grants on acceptance and refuses an old grant form after a transfer back", async () => {
  const sender = await invite("studio");
  const recipient = await invite("gallery");
  const {
    visitor,
    params: { project: name },
  } = sender;
  const { projectId, ownership } = await open(sender);
  const membershipId = await membershipOf(sender, sender.accountId);
  const give = (term: number) =>
    visitor.run(() =>
      saveSitePermissions({
        projectId,
        ownership: term,
        membershipId,
        changes: [{ permission: "previews.create" }],
      }),
    );
  expect(await give(ownership)).toMatchObject({ ok: true });
  expect(
    await visitor.run(() => moveToOrganization({ name, organization: "Organization of gallery" })),
  ).toMatchObject({ ok: true, value: { hasMoved: false } });
  expect((await open(sender)).grants).toHaveLength(1);
  const offer = await reviewOffer(recipient, sender);
  const offeredAt = await operator.run(async () => site.now());
  await local.advance("1 minute");
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  await expect(open(sender)).rejects.toSatisfy(isNotFound);
  expect((await recipient.visitor.run(() => openSiteGrants({ name }))).grants).toEqual([]);

  expect(
    await recipient.visitor.run(() =>
      moveToOrganization({ name, organization: "Organization of studio" }),
    ),
  ).toMatchObject({ ok: true });
  const back = await reviewOffer(sender, sender);
  await local.advance("1 minute");
  expect(await visitor.run(() => takeSite(back))).toMatchObject({ ok: true });
  expect(await give(ownership)).toMatchObject({ ok: false, code: "refused" });
  const current = await open(sender);
  expect(current.grants).toEqual([]);
  expect(await give(current.ownership)).toMatchObject({ ok: true });
  expect((await open(sender)).grants).toMatchObject([
    { membershipId, permission: "previews.create" },
  ]);

  const middle = await sender.assignment({ ownership: 1 });
  expect.assert(middle?.until);
  expect(await sender.assignment({ at: middle.since })).toMatchObject({
    organizationId: recipient.organizationId,
    ownership: 1,
  });
  expect(await sender.assignment({ at: middle.until })).toMatchObject({
    organizationId: sender.organizationId,
    ownership: 2,
    until: null,
  });
  const original = await sender.assignment({ at: offeredAt });
  expect(original).toMatchObject({
    organizationId: sender.organizationId,
    ownership: 0,
    until: middle.since,
  });
  expect.assert(original);
  expect(await sender.assignment({ at: new Date(original.since.getTime() - 1) })).toBeNull();
});

it("never carries a concurrent grant to the receiving organization", async () => {
  const sender = await invite("river");
  const recipient = await invite("sea");
  const {
    visitor,
    params: { project: name },
  } = sender;
  const membershipId = await membershipOf(sender, sender.accountId);
  const { projectId, ownership } = await open(sender);
  expect(
    await visitor.run(() => moveToOrganization({ name, organization: "Organization of sea" })),
  ).toMatchObject({ ok: true });
  const offer = await reviewOffer(recipient, sender);
  const take = () => recipient.visitor.run(() => takeSite(offer));
  const give = () =>
    visitor.run(() =>
      saveSitePermissions({
        projectId,
        ownership,
        membershipId,
        changes: [{ permission: "data.restore" }],
      }),
    );
  const [moved, granted] = await Promise.all([take(), give()]);
  expect(moved.ok || granted.ok).toBe(true);
  const completed = moved.ok ? moved : await take();
  expect(completed).toMatchObject({ ok: true });
  expect(await give()).toMatchObject({ ok: false, code: "refused" });
  expect((await recipient.visitor.run(() => openSiteGrants({ name }))).grants).toEqual([]);
});

it("lets the owner revoke a blocked member's access without granting new permissions", async () => {
  const owner = await invite("greenhouse");
  const member = await join(owner, "grower@example.com", "member");
  const membershipId = await membershipOf(owner, member.id);
  const { projectId, ownership } = await open(owner);
  const target = { projectId, ownership, membershipId };
  const give = () =>
    owner.visitor.run(() =>
      saveSitePermissions({ ...target, changes: [{ permission: "data.export" }] }),
    );
  expect(await give()).toMatchObject({ ok: true });
  const [grant] = (await open(owner)).grants;
  expect.assert(grant);

  await operator.run(() => site.system.accounts.block(member.id));
  expect(
    await owner.visitor.run(() =>
      saveSitePermissions({
        projectId,
        ownership,
        membershipId,
        changes: [{ permission: grant.permission, grantId: grant.id }],
      }),
    ),
  ).toMatchObject({ ok: true });
  expect(await give()).toMatchObject({ ok: false, code: "refused" });
  expect((await open(owner)).grants).toEqual([]);
});
