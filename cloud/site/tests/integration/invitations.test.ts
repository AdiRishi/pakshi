import { expect, it } from "vitest";

import { openDoor } from "../../src/pages/frame";
import { readDeeds } from "../../src/pages/installation";
import {
  chooseAdministrator,
  inviteAnybody,
  openOrganization,
  setRole,
  takeOut,
} from "../../src/pages/people";
import { admit } from "../../src/people/admission";
import { openPerson } from "../../src/people/list";
import { setAdministrator } from "../../src/people/members";
import { AdministratorNeeded, openAsAdministrator } from "../../src/people/people";
import { removeAddress } from "../../src/people/removal";
import { site } from "../../src/site";
import {
  accept,
  changeAddress,
  intercept,
  invite,
  join,
  local,
  openInstallation,
  sitesOf,
} from "../cloud";

const { visitor: ada, by: asAdministrator, remove, findRemoved } = await openInstallation();

it("keeps somebody out who comes with another address of their mailbox, or after their account was erased", async () => {
  const comesIn = async (email: string) => {
    const visitor = await local.visitor({ email });
    const { signedIn } = await visitor.run(() => openDoor());
    return { id: visitor.accountId ?? "", signedIn };
  };
  const zoe = await comesIn("zoe@pakshi-installation.example");
  expect(zoe.signedIn).toBe(true);
  await remove(zoe.id);
  await expect(local.visitor({ email: "zoe+site@pakshi-installation.example" })).rejects.toThrow(
    "blocked",
  );

  await ada.run(() =>
    site.system.data.removals.create({
      person: "erased",
      name: null,
      addresses: [{ email: "yan@pakshi-installation.example" }],
      accounts: [{ account: "erased" }],
      isEverywhere: false,
      by: "ada@acme.example",
      at: site.now(),
    }),
  );
  expect(await comesIn("Yan+2@pakshi-installation.example")).toMatchObject({ signedIn: false });
  await expect(local.visitor({ email: "yan@pakshi-installation.example" })).rejects.toThrow(
    "blocked",
  );
});

it("removes an address whose owner has deleted their account", async () => {
  const owner = await invite("leaves");
  await owner.deploy("one");
  const mia = await join(owner, "mia@example.com", "member");
  await owner.setStaff("mia@example.com", "owner@example.com");
  const origin = await mia.visitor.run(async () => new URL(site.url("/")).origin);
  const erase = () =>
    mia.visitor.fetch("/pakshi/account/delete", {
      method: "POST",
      body: new URLSearchParams(),
      headers: { Origin: origin },
    });
  expect((await erase()).status).toBe(409);
  const organization = owner.organizationId;
  const { members } = await mia.visitor.run(() => openOrganization({ id: organization }));
  const miaMember = members.find(({ accountId }) => accountId === mia.id);
  expect.assert(miaMember);
  expect(await mia.visitor.run(() => takeOut({ organization, id: miaMember.id }))).toMatchObject({
    ok: true,
  });
  expect((await erase()).status).toBe(303);
  expect(await ada.run(() => site.system.accounts.get({ id: mia.id }))).toBeNull();
  const by = await asAdministrator();
  await ada.run(() => removeAddress(by, "mia@example.com"));
  await local.advance("1 minute");
  expect((await findRemoved("mia@example.com"))?.open).toBeNull();
  expect(await owner.isOnStaff("mia@example.com")).toBe(false);
  const own = ada.run(() => removeAddress(by, "ada@acme.example"));
  await expect(own).rejects.toThrow("can't remove yourself");
});

it("refuses an administrator grant after the inviting administrator loses access", async () => {
  const by = await asAdministrator();
  const kai = await local.visitor({ email: "kai.i@acme.example" });
  await ada.run(() => setAdministrator(by, kai.accountId ?? "", true));
  const kais = await kai.run(() => openAsAdministrator({ id: kai.accountId ?? "" }));
  await ada.run(() => setAdministrator(by, kai.accountId ?? "", false));
  const stranger = { email: "private@home.example", isAdministrator: true };
  await expect(kai.run(() => admit(kais, stranger))).rejects.toThrow(AdministratorNeeded);
  const outsider = await local.visitor({ email: stranger.email });
  expect(await sitesOf(outsider)).toEqual([]);
  await expect(
    outsider.run(() => openAsAdministrator({ id: outsider.accountId ?? "" })),
  ).rejects.toThrow(AdministratorNeeded);
});

it("requires separate administrator readmission before a removed recipient can join", async () => {
  const owner = await invite("invites");
  const ivy = await join(owner, "ivy@example.com", "member");
  await remove(ivy.id);
  const inviteTo = (organization: string) =>
    ada.run(() => inviteAnybody({ email: "ivy@example.com", organization, role: "member" }));
  expect(await inviteTo(crypto.randomUUID())).toMatchObject({ ok: false });
  expect(await inviteTo(owner.organizationId)).toMatchObject({ ok: false });
  expect(await findRemoved("ivy@example.com")).toBeDefined();
  await expect(local.visitor({ email: "ivy@example.com" })).rejects.toThrow("blocked");

  expect(
    await ada.run(() =>
      inviteAnybody({ email: "ivy@example.com", organization: null, role: "none" }),
    ),
  ).toMatchObject({ ok: true });
  expect(await inviteTo(owner.organizationId)).toMatchObject({ ok: true });
  expect(await findRemoved("ivy@example.com")).toBeUndefined();
  const back = await local.visitor({ email: "ivy@example.com" });
  expect(await sitesOf(back)).toEqual([]);
  await accept(back, owner.organizationId);
  expect(await sitesOf(back)).toEqual([]);
});

it("invites whoever has the address now, and leaves a removed person out who had it before", async () => {
  const owner = await invite("desk");
  await owner.deploy("one");
  const max = await join(owner, "web@example.com", "owner");
  await changeAddress(max.visitor, "max.b@home.example");
  await remove(max.id);

  expect(
    await ada.run(() =>
      inviteAnybody({
        email: "web@example.com",
        organization: owner.organizationId,
        role: "owner",
      }),
    ),
  ).toMatchObject({ ok: true });
  const nia = await local.visitor({ email: "web@example.com" });
  expect(nia.accountId).not.toBe(max.id);
  await accept(nia, owner.organizationId);
  expect(await sitesOf(nia)).toEqual([]);
  await expect(local.visitor({ email: "max.b@home.example" })).rejects.toThrow("blocked");
  expect(await findRemoved("max.b@home.example")).toBeDefined();
  // Her account in a Studio stays when everything about him is looked at once more.
  await owner.setStaff("web@example.com", "owner@example.com");
  await remove(max.id);
  await local.advance("0 minutes");
  expect(await owner.isOnStaff("web@example.com")).toBe(true);
});

it("removes one of two people who share a mailbox, and names the other", async () => {
  const owner = await invite("shares");
  const [ann, ben] = [
    await join(owner, "office+ann@example.com", "member"),
    await join(owner, "office+ben@example.com", "member", ["site.read"]),
  ];
  const others = async () => (await ada.run(() => openPerson(ann.id))).sameMailbox;
  expect(await others()).toEqual([{ id: ben.id, name: "office+ben@example.com" }]);
  await remove(ann.id);
  expect(await others()).toEqual([{ id: ben.id, name: "office+ben@example.com" }]);
  expect(await ben.ask((cloud) => cloud.project.status({ params: owner.params }))).toMatchObject({
    name: "shares-site",
  });
  await expect(local.visitor({ email: "office+new@example.com" })).rejects.toThrow("blocked");
});

it("lets in whoever was in the mailbox before, also if they open the website later than the removal", async () => {
  const owner = await invite("shared");
  const ann = await join(owner, "counter+ann@example.com", "member");
  const email = "counter+ben@example.com";
  const ben = await local.visitor({ email });
  expect(
    await ada.run(() =>
      inviteAnybody({ email, organization: owner.organizationId, role: "owner" }),
    ),
  ).toMatchObject({ ok: true });
  await remove(ann.id);
  expect(await ben.run(() => openDoor())).toMatchObject({ signedIn: true });
  await accept(ben, owner.organizationId);
  expect(await sitesOf(ben)).toEqual([]);
  expect((await findRemoved("counter+ann@example.com"))?.id).toBe(ann.id);
});

it("gives an address to nobody else while the earlier account can still open a Studio", async () => {
  const owner = await invite("silent");
  await owner.deploy("one");
  const max = await join(owner, "info@example.com", "owner");
  await changeAddress(max.visitor, "max.s@home.example");
  await owner.setStaff("info@example.com", "owner@example.com");
  const recover = intercept(({ url }) =>
    url.includes("silent-site--studio.sites.example")
      ? new Response("no", { status: 500 })
      : undefined,
  );
  await remove(max.id);
  const inviteNew = () =>
    ada.run(() =>
      inviteAnybody({
        email: "info@example.com",
        organization: owner.organizationId,
        role: "member",
      }),
    );
  expect(await inviteNew()).toMatchObject({
    ok: false,
    message: expect.stringContaining("on the staff of silent-site"),
  });
  recover();
  await local.advance("6 minutes");
  expect(await inviteNew()).toMatchObject({ ok: true });
  expect(await owner.isOnStaff("info@example.com")).toBe(false);
});

it("records a role change separately from the original invitation and administrator grant", async () => {
  const owner = await invite("lines");
  const { id } = await join(owner, "lea.w@acme.example", "owner");
  const organization = owner.organizationId;
  const { members } = await ada.run(() => openOrganization({ id: organization }));
  const lea = members.find((member) => member.accountId === id);
  expect.assert(lea);
  expect(await ada.run(() => setRole({ organization, id: lea.id, role: "member" }))).toMatchObject({
    ok: true,
  });
  expect(await ada.run(() => chooseAdministrator({ id, isOne: true }))).toMatchObject({ ok: true });
  const { items } = await ada.run(() =>
    readDeeds({ search: "lea.w@acme.example", area: "people" }),
  );
  expect(
    items.toSorted((a, b) => a.what.localeCompare(b.what)).map(({ what, role }) => [what, role]),
  ).toEqual([
    ["administrator.made", null],
    ["person.invited", "owner"],
    ["person.joined", "owner"],
    ["person.role", "member"],
  ]);
});

it("names what a removal can't end", async () => {
  const owner = await invite("knows");
  await owner.deploy("one");
  const una = await join(owner, "una@example.com", "member", ["accounts.signInLink"]);
  await una.ask((cloud) =>
    cloud.data.signInLink({ params: owner.params, payload: { email: "client@home.example" } }),
  );
  const staying = [{ email: "u@home.example", of: "una@example.com", why: "invited" }];
  const recover = intercept(({ url }) =>
    url.includes("knows-site--studio.sites.example/deploy/staff/remove")
      ? Response.json({ removed: ["una@example.com"], hasOwner: true, staying })
      : undefined,
  );
  await remove(una.id);
  await local.advance("0 minutes");
  recover();
  const person = await ada.run(() => openPerson(una.id));
  expect(person.known).toMatchObject([
    { what: "site.sign_in_link", about: "client@home.example", project: "knows-site" },
  ]);
  expect(person.staying).toEqual([
    { email: "u@home.example", why: "invited", project: "knows-site" },
  ]);
});
