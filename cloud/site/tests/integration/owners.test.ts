import { NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { openDoor } from "../../src/pages/frame";
import { readDeeds } from "../../src/pages/installation";
import {
  addMember,
  chooseAdministrator,
  endOrganization,
  inviteAnybody,
  newOrganization,
  openOne,
  openOrganization,
  openOrganizations,
  removeFromAll,
  setRole,
  takeOut,
} from "../../src/pages/people";
import { site } from "../../src/site";
import { invite, join, local, named, openInstallation, sitesOf } from "../cloud";
import { draw } from "../draw";

const { visitor: ada, id: adaId } = await openInstallation();
await ada.run(() => openDoor());

it("records the creator as the first owner once and keeps the history after deletion", async () => {
  const create = () => ada.run(() => newOrganization({ name: "Print" }));
  expect(await create()).toMatchObject({ ok: true });
  expect(await create()).toMatchObject({
    ok: false,
    message: expect.stringContaining("already exists"),
  });
  const print = (await ada.run(() => openOrganizations())).find(({ name }) => name === "Print");
  expect.assert(print);
  const { id } = print;
  expect((await ada.run(() => openOrganization({ id }))).members).toMatchObject([
    { email: named, role: "owner" },
  ]);
  expect(await ada.run(() => endOrganization({ id }))).toMatchObject({ ok: true });
  expect((await ada.run(() => openOne({ id: adaId }))).organizations).toEqual([]);
  const { items } = await ada.run(() => readDeeds({ search: "Print" }));
  expect(items).toHaveLength(2);
  expect(items).toContainEqual(
    expect.objectContaining({
      what: "organization.made",
      organizationName: "Print",
      by: named,
      role: "owner",
    }),
  );
  expect(items).toContainEqual(
    expect.objectContaining({ what: "organization.deleted", organizationName: "Print", by: named }),
  );
});

it("never blocks the first owner when organization creation races with removal", async () => {
  const kai = await local.visitor({ email: "kai@pakshi-installation.example" });
  const id = kai.accountId;
  expect.assert(id);
  await kai.run(() => openDoor());
  expect(await ada.run(() => chooseAdministrator({ id, isOne: true }))).toMatchObject({ ok: true });
  const [removed, created] = await Promise.all([
    ada.run(() => removeFromAll({ id })),
    kai.run(() => newOrganization({ name: "Press" })),
  ]);
  expect(removed.ok).not.toBe(created.ok);
  const press = (await ada.run(() => openOrganizations())).find(({ name }) => name === "Press");
  const members = press ? (await kai.run(() => openOrganization({ id: press.id }))).members : [];
  expect(members).toMatchObject(removed.ok ? [] : [{ accountId: id, role: "owner" }]);
});

it("keeps one owner when two owners demote themselves together", async () => {
  const first = await invite("first");
  const second = await join(first, "second@example.com", "owner");
  const organization = first.organizationId;
  const roster = async () =>
    (await first.visitor.run(() => openOrganization({ id: organization }))).members;
  const members = await roster();
  const results = await Promise.all(
    members.map(({ id, accountId }) => {
      const { visitor } = accountId === first.accountId ? first : second;
      return visitor.run(() => setRole({ organization, id, role: "member" }));
    }),
  );
  expect(results.filter(({ ok }) => ok)).toHaveLength(1);
  expect((await roster()).map(({ role }) => role).sort()).toEqual(["member", "owner"]);
});

it("keeps a sole owner when another owner has only been invited", async () => {
  const { visitor, organizationId: organization } = await invite("sole");
  const {
    members: [owner],
  } = await visitor.run(() => openOrganization({ id: organization }));
  expect.assert(owner);
  expect(
    await ada.run(() => inviteAnybody({ organization, email: "later@example.com", role: "owner" })),
  ).toMatchObject({ ok: true });
  expect(await visitor.run(() => takeOut({ organization, id: owner.id }))).toMatchObject({
    ok: false,
    message: expect.stringContaining("another member"),
  });
});

it("does not rely on a blocked account to manage an organization", async () => {
  const first = await invite("active");
  const second = await join(first, "away@example.com", "owner");
  await ada.run(() => site.system.accounts.block(second.id));
  expect(await ada.run(() => removeFromAll({ id: first.accountId }))).toMatchObject({
    ok: false,
    code: "refused",
  });
  expect(await first.status()).toMatchObject({ name: "active-site" });
});

it("refuses to demote a sole owner through an administrator invitation", async () => {
  const { organizationId: organization } = await invite("again");
  expect(
    await ada.run(() =>
      inviteAnybody({ organization, email: "again@example.com", role: "member" }),
    ),
  ).toMatchObject({ ok: false, code: "refused" });
});

it("hands over one organization without removing the departing owner from another", async () => {
  const first = await invite("design");
  const other = await invite("press");
  const organization = first.organizationId;
  const email = "partner@example.com";
  const partner = await join(first, email, "member", ["site.read"]);
  await join(other, "design@example.com", "member", ["site.read"]);
  expect(await partner.visitor.run(() => newOrganization({ name: "Private" }))).toMatchObject({
    ok: false,
    code: "refused",
  });
  expect(await ada.run(() => removeFromAll({ id: first.accountId }))).toMatchObject({
    ok: false,
    code: "refused",
  });
  expect((await sitesOf(first.visitor)).sort()).toEqual(["design-site", "press-site"]);
  const { members } = await first.visitor.run(() => openOrganization({ id: organization }));
  const next = members.find((member) => member.email === email);
  const owner = members.find((member) => member.accountId === first.accountId);
  expect.assert(next && owner);
  expect(
    await first.visitor.run(() => setRole({ organization, id: next.id, role: "owner" })),
  ).toMatchObject({ ok: true });
  expect(await first.visitor.run(() => takeOut({ organization, id: owner.id }))).toMatchObject({
    ok: true,
  });
  expect(await sitesOf(first.visitor)).toEqual(["press-site"]);
  expect(await first.ask((cloud) => cloud.account.projects())).toEqual([{ name: "press-site" }]);
  await expect(first.status()).rejects.toThrow(NoProject);
  expect(
    await partner.ask((cloud) => cloud.project.status({ params: first.params })),
  ).toMatchObject({ name: "design-site" });
  expect(
    await partner.visitor.run(() =>
      addMember({ organization, email: "new@pakshi-installation.example", role: "member" }),
    ),
  ).toMatchObject({ ok: true });
});

it("keeps an organization while its site is live or waiting for permanent deletion", async () => {
  const owner = await invite("archive");
  const remove = () => ada.run(() => endOrganization({ id: owner.organizationId }));
  expect(await remove()).toMatchObject({ ok: false, code: "refused" });
  await owner.ask((cloud) => cloud.deletion.start({ params: owner.params }));
  expect(await remove()).toMatchObject({
    ok: false,
    message: expect.stringContaining("Deleted sites"),
  });
  expect(await owner.status()).toMatchObject({ dataGoesAt: expect.any(Date) });
});

async function erase(visitor: typeof ada) {
  const origin = await visitor.run(async () => new URL(site.url("/")).origin);
  return visitor.fetch("/pakshi/account/delete", {
    method: "POST",
    body: new URLSearchParams(),
    headers: { Origin: origin },
  });
}

it("keeps a sole owner's account and explains how to hand over", async () => {
  const { visitor, status } = await invite("erase");
  expect((await draw(visitor, "/account")).text).toContain("Leave each organization");
  expect((await erase(visitor)).status).toBe(409);
  expect(await status()).toMatchObject({ name: "erase-site" });
});

it("keeps an installation administrator even without memberships", async () => {
  expect((await erase(ada)).status).toBe(409);
  expect(await ada.run(() => openOne({ id: adaId }))).toMatchObject({
    isAdministrator: true,
    organizations: [],
  });
});
