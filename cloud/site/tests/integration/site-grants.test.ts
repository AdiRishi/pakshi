import { isNotFound } from "@tanstack/react-router";
import { expect, it } from "vitest";

import { readDeeds } from "../../src/pages/installation";
import {
  chooseAdministrator,
  grantSitePermission,
  openOrganization,
  openSiteGrants,
  revokeSitePermission,
  takeOut,
} from "../../src/pages/people";
import { createSite } from "../../src/pages/sites";
import { invite, type Invited, join, openInstallation } from "../cloud";

const { visitor: operator } = await openInstallation();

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
      grantSitePermission({ projectId, ownership, membershipId, permission: "previews.create" }),
    ),
  ).toMatchObject({ ok: true });
  expect((await open(owner)).grants).toMatchObject([
    { membershipId, permission: "previews.create" },
  ]);
  expect((await visitor.run(() => openSiteGrants({ name }))).grants).toEqual([]);
});

it("keeps grant administration with accepted owners, including owners who are also operators", async () => {
  const owner = await invite("press");
  const member = await join(owner, "writer@example.com", "member");
  const outsider = await invite("library");
  const { projectId, ownership } = await open(owner);
  const membershipId = await membershipOf(owner, owner.accountId);
  const give = (visitor: Invited["visitor"]) =>
    visitor.run(() =>
      grantSitePermission({ projectId, ownership, membershipId, permission: "releases.deploy" }),
    );
  expect(
    await owner.visitor.run(() =>
      grantSitePermission({ projectId, ownership, membershipId, permission: "site.read" }),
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
      await visitor.run(() => revokeSitePermission({ projectId, ownership, grantId: grant.id })),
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
      grantSitePermission({ projectId, ownership, membershipId, permission: "source.read" }),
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
      grantSitePermission({ projectId, ownership, membershipId, permission: "site.read" }),
    );
  const attempts = await Promise.all([give(), give()]);
  expect(attempts.filter(({ ok }) => ok)).toHaveLength(1);
  const [first] = (await open(owner)).grants;
  expect.assert(first);
  const revoke = () =>
    visitor.run(() => revokeSitePermission({ projectId, ownership, grantId: first.id }));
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
    await visitor.run(() => grantSitePermission({ ...target, permission: "site.read" })),
  ).toMatchObject({ ok: true });
  const give = () =>
    visitor.run(() => grantSitePermission({ ...target, permission: "data.export" }));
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
