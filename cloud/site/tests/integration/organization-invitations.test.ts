import { expect, it, vi } from "vitest";

import { openDoor } from "../../src/pages/frame";
import { readDeeds } from "../../src/pages/installation";
import {
  addMember,
  chooseAdministrator,
  endOrganization,
  inviteAnybody,
  newOrganization,
  openOrganization,
  openOrganizations,
  respond,
  reviseInvitation,
  setRole,
  takeOut,
} from "../../src/pages/people";
import { openSites } from "../../src/pages/sites";
import { site } from "../../src/site";
import { accept, changeAddress, invite, join, local, openInstallation, sitesOf } from "../cloud";
import { draw } from "../draw";

const { visitor: ada, remove } = await openInstallation();

it("keeps a new recipient out of the roster and sites after sign-in", async () => {
  const { visitor, organizationId: organization } = await invite("newcomer");
  const email = "newcomer@outside.example";
  expect(await ada.run(() => inviteAnybody({ email, organization, role: "member" }))).toMatchObject(
    { ok: true },
  );
  const recipient = await local.visitor({ email });
  await recipient.run(() => openDoor());
  await recipient.run(() => openDoor());
  expect(await sitesOf(recipient)).toEqual([]);
  expect((await visitor.run(() => openOrganization({ id: organization }))).members).toHaveLength(1);
});

it("requires an existing account to accept before the sole owner can leave", async () => {
  const { visitor, organizationId: organization } = await invite("editor");
  const email = "editor@pakshi-installation.example";
  const recipient = await local.visitor({ email });
  await recipient.run(() => openDoor());
  const {
    members: [owner],
  } = await visitor.run(() => openOrganization({ id: organization }));
  expect.assert(owner);
  expect(await visitor.run(() => addMember({ email, organization, role: "owner" }))).toMatchObject({
    ok: true,
  });
  expect(await visitor.run(() => takeOut({ organization, id: owner.id }))).toMatchObject({
    ok: false,
    code: "refused",
  });
  expect(await sitesOf(recipient)).toEqual([]);
});

it("accepts once and declines another organization's invitation independently", async () => {
  const music = await invite("music");
  const sport = await invite("sport");
  const email = "reader@pakshi-installation.example";
  const recipient = await local.visitor({ email });
  for (const { visitor, organizationId } of [music, sport])
    expect(
      await visitor.run(() => addMember({ email, organization: organizationId, role: "owner" })),
    ).toMatchObject({ ok: true });
  await recipient.run(() => openDoor());
  const { invitations } = await recipient.run(() => openSites());
  expect(invitations).toHaveLength(2);
  const first = invitations.find(({ organizationId }) => organizationId === music.organizationId);
  const second = invitations.find(({ organizationId }) => organizationId === sport.organizationId);
  expect.assert(first && second);
  const joinMusic = () => recipient.run(() => respond({ id: first.id, choice: "accept" }));
  const results = await Promise.all([joinMusic(), joinMusic()]);
  expect(results.filter(({ ok }) => ok)).toHaveLength(1);
  expect(await recipient.run(() => respond({ id: second.id, choice: "decline" }))).toMatchObject({
    ok: true,
  });
  expect(await recipient.run(() => respond({ id: second.id, choice: "accept" }))).toMatchObject({
    ok: false,
  });
  expect((await recipient.run(() => openSites())).invitations).toEqual([]);
  expect(await sitesOf(recipient)).toEqual([]);
  const { items } = await ada.run(() => readDeeds({ search: email, area: "people" }));
  expect(items.filter(({ by }) => by === email)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        what: "person.joined",
        organizationName: "Organization of music",
        role: "owner",
      }),
      expect.objectContaining({
        what: "person.declined",
        organizationName: "Organization of sport",
      }),
    ]),
  );
  expect(items.filter(({ what }) => what === "person.joined")).toHaveLength(1);
});

it("refuses an answer from another account and invalidates both replaced and revoked invitations", async () => {
  const { visitor, organizationId: organization } = await invite("film");
  const email = "film@pakshi-installation.example";
  const recipient = await local.visitor({ email });
  expect(await visitor.run(() => addMember({ email, organization, role: "member" }))).toMatchObject(
    { ok: true },
  );
  const pending = async () => {
    const [one] = (await visitor.run(() => openOrganization({ id: organization }))).invitations;
    expect.assert(one);
    return one;
  };
  const first = await pending();
  expect(await ada.run(() => respond({ id: first.id, choice: "decline" }))).toMatchObject({
    ok: false,
  });
  expect(await ada.run(() => respond({ id: first.id, choice: "accept" }))).toMatchObject({
    ok: false,
  });
  expect(
    await visitor.run(() => reviseInvitation({ organization, id: first.id, choice: "resend" })),
  ).toMatchObject({ ok: true });
  const next = await pending();
  expect(await recipient.run(() => respond({ id: first.id, choice: "accept" }))).toMatchObject({
    ok: false,
  });
  expect((await recipient.run(() => openSites())).invitations).toMatchObject([{ id: next.id }]);
  expect(
    await visitor.run(() => reviseInvitation({ organization, id: next.id, choice: "revoke" })),
  ).toMatchObject({ ok: true });
  expect(await recipient.run(() => respond({ id: next.id, choice: "accept" }))).toMatchObject({
    ok: false,
  });
  expect(await sitesOf(recipient)).toEqual([]);
});

it("never revives an invitation when the inviter becomes an owner again", async () => {
  const owner = await invite("dance");
  const organization = owner.organizationId;
  const colleague = await join(owner, "dancer@example.com", "owner");
  const email = "dance@pakshi-installation.example";
  const recipient = await local.visitor({ email });
  expect(
    await colleague.visitor.run(() => addMember({ email, organization, role: "member" })),
  ).toMatchObject({ ok: true });
  const {
    members,
    invitations: [pending],
  } = await owner.visitor.run(() => openOrganization({ id: organization }));
  const sender = members.find(({ accountId }) => accountId === colleague.id);
  expect.assert(sender && pending);
  const shown = async () => {
    const { rows } = await draw(owner.visitor, `/organizations/${organization}`);
    return rows.find(({ text }) => text.includes(email))?.text;
  };
  expect(await shown()).toContain("Expires");
  for (const role of ["member", "owner"] as const) {
    expect(
      await owner.visitor.run(() => setRole({ organization, id: sender.id, role })),
    ).toMatchObject({ ok: true });
    expect(await recipient.run(() => respond({ id: pending.id, choice: "accept" }))).toMatchObject({
      ok: false,
    });
    expect(await shown()).toContain("can't be accepted any more");
  }
  expect(
    await owner.visitor.run(() =>
      reviseInvitation({ organization, id: pending.id, choice: "resend" }),
    ),
  ).toMatchObject({ ok: true });
  expect(await shown()).toContain("Expires");
  await accept(recipient, organization);
  expect(await sitesOf(recipient)).toEqual([]);
});

it("binds an outstanding invitation to both the account and its original address", async () => {
  const { visitor, organizationId: organization } = await invite("theatre");
  const email = "stage@pakshi-installation.example";
  const current = await local.visitor({ email });
  expect(await visitor.run(() => addMember({ email, organization, role: "owner" }))).toMatchObject({
    ok: true,
  });
  const [pending] = (await current.run(() => openSites())).invitations;
  expect.assert(pending);
  const next = "backstage@pakshi-installation.example";
  await changeAddress(current, next);
  const former = await local.visitor({ email: next });
  expect(former.accountId).toBe(current.accountId);
  const newPerson = await local.visitor({ email });
  expect(newPerson.accountId).not.toBe(current.accountId);
  for (const person of [former, newPerson]) {
    expect((await person.run(() => openSites())).invitations).toEqual([]);
    expect(await person.run(() => respond({ id: pending.id, choice: "accept" }))).toMatchObject({
      ok: false,
    });
  }
  const { rows } = await draw(visitor, `/organizations/${organization}`);
  const row = rows.find(({ text }) => text.includes(email));
  expect(row?.text).toContain("changed their email address");
  expect(row?.buttons).toEqual(["Revoke"]);
  expect(
    await visitor.run(() => reviseInvitation({ organization, id: pending.id, choice: "resend" })),
  ).toMatchObject({ ok: false });
  expect(await visitor.run(() => addMember({ email, organization, role: "member" }))).toMatchObject(
    { ok: true },
  );
  await accept(newPerson, organization);
  expect((await visitor.run(() => openOrganization({ id: organization }))).invitations).toEqual([]);
  expect(await sitesOf(former)).toEqual([]);
});

it("keeps old invitations closed after an administrator lets the recipient sign in again", async () => {
  const { visitor, organizationId: organization } = await invite("swim");
  const email = "swim@pakshi-installation.example";
  const recipient = await local.visitor({ email });
  expect(await visitor.run(() => addMember({ email, organization, role: "owner" }))).toMatchObject({
    ok: true,
  });
  const [pending] = (await recipient.run(() => openSites())).invitations;
  expect.assert(pending && recipient.accountId);
  await remove(recipient.accountId);
  expect(await ada.run(() => inviteAnybody({ email, organization, role: "owner" }))).toMatchObject({
    ok: false,
  });
  expect(
    await ada.run(() => inviteAnybody({ email, organization: null, role: "none" })),
  ).toMatchObject({ ok: true });
  const back = await local.visitor({ email });
  expect(await back.run(() => respond({ id: pending.id, choice: "accept" }))).toMatchObject({
    ok: false,
  });
  expect(await sitesOf(back)).toEqual([]);
});

it("drops open invitations with the organization", async () => {
  expect(await ada.run(() => newOrganization({ name: "Closed" }))).toMatchObject({ ok: true });
  const closed = (await ada.run(() => openOrganizations())).find(({ name }) => name === "Closed");
  expect.assert(closed);
  const email = "closed@pakshi-installation.example";
  const recipient = await local.visitor({ email });
  expect(
    await ada.run(() => addMember({ email, organization: closed.id, role: "owner" })),
  ).toMatchObject({ ok: true });
  const [pending] = (await recipient.run(() => openSites())).invitations;
  expect.assert(pending);
  expect(await ada.run(() => endOrganization({ id: closed.id }))).toMatchObject({ ok: true });
  expect((await recipient.run(() => openSites())).invitations).toEqual([]);
  expect(await recipient.run(() => respond({ id: pending.id, choice: "accept" }))).toMatchObject({
    ok: false,
  });
});

it("refuses an invitation at its seven-day deadline", async () => {
  const { visitor, organizationId: organization } = await invite("choir");
  const email = "choir@pakshi-installation.example";
  const recipient = await local.visitor({ email });
  const issued = new Date("2027-03-01T00:00:00Z");
  using clock = vi.spyOn(site, "now").mockReturnValue(issued);
  expect(await visitor.run(() => addMember({ email, organization, role: "member" }))).toMatchObject(
    { ok: true },
  );
  const [pending] = (await recipient.run(() => openSites())).invitations;
  expect.assert(pending);
  clock.mockReturnValue(new Date("2027-03-08T00:00:00Z"));
  expect((await recipient.run(() => openSites())).invitations).toEqual([]);
  expect(await recipient.run(() => respond({ id: pending.id, choice: "accept" }))).toMatchObject({
    ok: false,
  });
  expect(await sitesOf(recipient)).toEqual([]);
});

it("does not carry an administrator's invitation into a later appointment", async () => {
  const { organizationId: organization } = await invite("books");
  const manager = await local.visitor({ email: "desk@pakshi-installation.example" });
  const id = manager.accountId;
  expect.assert(id);
  const appoint = (isOne: boolean) => ada.run(() => chooseAdministrator({ id, isOne }));
  expect(await appoint(true)).toMatchObject({ ok: true });
  const email = "print@outside.example";
  expect(
    await manager.run(() => inviteAnybody({ organization, email, role: "owner" })),
  ).toMatchObject({ ok: true });
  const recipient = await local.visitor({ email });
  const [pending] = (await recipient.run(() => openSites())).invitations;
  expect.assert(pending);
  expect(await appoint(false)).toMatchObject({ ok: true });
  expect(await appoint(true)).toMatchObject({ ok: true });
  expect(await recipient.run(() => respond({ id: pending.id, choice: "accept" }))).toMatchObject({
    ok: false,
  });
  expect(await sitesOf(recipient)).toEqual([]);
});

it("lets a recipient erase their account without leaving or passing the invitation to the next account", async () => {
  const { visitor, organizationId: organization } = await invite("paper");
  const email = "paper@pakshi-installation.example";
  const recipient = await local.visitor({ email });
  expect(await visitor.run(() => addMember({ email, organization, role: "owner" }))).toMatchObject({
    ok: true,
  });
  const [pending] = (await recipient.run(() => openSites())).invitations;
  expect.assert(pending);
  const origin = await recipient.run(async () => new URL(site.url("/")).origin);
  const erased = await recipient.fetch("/pakshi/account/delete", {
    method: "POST",
    body: new URLSearchParams(),
    headers: { Origin: origin },
  });
  expect(erased.status).toBe(303);
  expect((await visitor.run(() => openOrganization({ id: organization }))).invitations).toEqual([]);
  const next = await local.visitor({ email });
  expect(await next.run(() => respond({ id: pending.id, choice: "accept" }))).toMatchObject({
    ok: false,
  });
});
