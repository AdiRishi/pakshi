import { isNotFound } from "@tanstack/react-router";
import { expect, it, onTestFinished } from "vitest";

import { listReleased } from "../../src/installation/runtimes";
import { openDoor } from "../../src/pages/frame";
import { openInstallation as openInstallationPage, readDeeds } from "../../src/pages/installation";
import {
  addMember,
  chooseAdministrator,
  inviteAnybody,
  openOne,
  openOrganization,
  openOrganizations,
  remind,
} from "../../src/pages/people";
import { site } from "../../src/site";
import { intercept, invite, join, local, openInstallation } from "../cloud";
import { draw } from "../draw";

const { visitor: ada, remove } = await openInstallation();
const lettersTo = async (email: string) =>
  (await local.emails()).filter(({ to }) => to === email).length;

it("tracks installation invitations until arrival, including after a removal", async () => {
  const email = "wren@elsewhere.example";
  const invitation = { email, organization: null, role: "none" } as const;
  expect(await ada.run(() => inviteAnybody(invitation))).toMatchObject({ ok: true });
  const wren = await local.visitor({ email });
  const id = wren.accountId ?? "";
  const invited = async () => (await ada.run(() => openOne({ id }))).invited;
  expect(await invited()).toMatchObject({ by: "ada@acme.example" });

  const before = await lettersTo(email);
  expect(await ada.run(() => remind({ id }))).toMatchObject({ ok: true });
  expect(await lettersTo(email)).toBe(before + 1);

  await wren.run(() => openDoor());
  expect(await invited()).toBeNull();
  expect(await ada.run(() => remind({ id }))).toMatchObject({ ok: false });
  expect(await lettersTo(email)).toBe(before + 1);

  await remove(id);
  await ada.run(() => inviteAnybody(invitation));
  expect(await invited()).not.toBeNull();
});

it("shows which sites somebody can work on through each organization, before what a removal does", async () => {
  const [fern, moss] = [await invite("fern"), await invite("moss")];
  const { id } = await join(fern, "robin@example.com", "member", ["site.read"]);
  const page = await draw(ada, `/people/${id}`);
  expect(page.text).toContain("permissions for 1 site");
  const organization = page.rows.find(({ links }) =>
    links.includes(`/organizations/${fern.organizationId}`),
  );
  expect.assert(organization);
  expect(organization.text).toContain("Organization of fern");
  expect(organization.text).toContain("fern-site");
  expect(organization.text).toContain("Member");
  expect(page.text).not.toMatch(/moss|Remove from/u);
  expect((await draw(fern.visitor, `/people/${id}`)).text).toContain("This page isn't here");
  await expect(
    moss.visitor.run(() => openOrganization({ id: fern.organizationId })),
  ).rejects.toSatisfy(isNotFound);
});

it("says what a removal still has to do until each Studio has answered", async () => {
  const elder = await invite("elder");
  await elder.deploy("one");
  const { id } = await join(elder, "heron@example.com", "member");
  await elder.setStaff("heron@example.com", "owner@example.com");
  const recover = intercept(({ url }) =>
    url.includes("elder-site--studio.sites.example")
      ? new Response("no", { status: 500 })
      : undefined,
  );
  await remove(id);
  await local.advance("0 minutes");
  const removal = async () => {
    const { rows } = await draw(ada, "/people/removed");
    const row = rows.find(({ links }) => links.includes(`/people/${id}`));
    expect.assert(row);
    expect(row.text).toContain("heron@example.com");
    return row.text;
  };
  const pending = await removal();
  expect(pending).toContain("Removal in progress");
  expect(pending).toContain("Studio of elder-site");
  const detail = (await draw(ada, `/people/${id}`)).text;
  expect(detail).toContain("Studio of elder-site");
  expect(detail).toContain("hasn't responded");
  recover();
  await local.advance("2 minutes");
  expect(await removal()).toContain("Removed from every Studio");
  expect((await draw(ada, `/people/${id}`)).text).toContain(
    "no longer have access to this console or any Studio",
  );
});

it("puts a version that has stopped before everything else about the installation", async () => {
  const birch = await invite("birch");
  await birch.deploy("one");
  expect((await draw(ada, "/installation")).text).toMatch(/1 step left.+Second administrator/u);
  await ada.run(async () => {
    const [current] = await listReleased();
    expect.assert(current);
    const { runtimes } = site.system.data;
    await runtimes.update(current.id, { stopped: true, refusedBy: "birch-site" });
    onTestFinished(async () => {
      await ada.run(() => runtimes.update(current.id, { stopped: false, refusedBy: null }));
    });
  });
  const { text, rows } = await draw(ada, "/installation");
  expect(text).toContain("1 item needs attention");
  const stopped = rows.find((row) => row.text.includes("has stopped"));
  expect.assert(stopped);
  expect(stopped.text).toContain("birch-site");
  expect(stopped.buttons).toContain("Continue rollout");
  expect(text).toContain("Next steps");
  expect(text.indexOf("Continue rollout")).toBeLessThan(text.indexOf("Next steps"));
});

it("waits for the second administrator to sign in before the installation is set up", async () => {
  await invite("hazel");
  const email = "backup@elsewhere.example";
  const steps = async () => {
    const { text, rows } = await draw(ada, "/installation");
    return { text, people: rows.find((row) => row.text.includes("Second administrator")) };
  };
  expect((await steps()).people?.links).toEqual(["/people"]);
  await ada.run(() => inviteAnybody({ email, organization: null, role: "administrator" }));
  const invited = await steps();
  expect(invited.text).toContain("1 step left");
  expect(invited.people?.text).toContain("Not signed in yet");
  expect(invited.people?.links).toEqual(["/people?list=invited"]);

  const backup = await local.visitor({ email });
  await backup.run(() => openDoor());
  expect((await steps()).text).not.toContain("1 step left");
});

it("doesn't count an invited member as an administrator before they have signed in", async () => {
  const maple = await invite("maple");
  const email = "stand-in@pakshi-installation.example";
  const organization = maple.organizationId;
  await maple.visitor.run(() => addMember({ organization, email, role: "member" }));
  const member = await local.visitor({ email });
  const id = member.accountId ?? "";
  expect(await ada.run(() => chooseAdministrator({ id, isOne: true }))).toMatchObject({ ok: true });
  const counted = async () => (await ada.run(() => openInstallationPage())).administrators;
  const before = await counted();
  expect((await ada.run(() => openOne({ id }))).invited).toMatchObject({ by: "ada@acme.example" });
  expect(await ada.run(() => remind({ id }))).toMatchObject({ ok: true });

  await member.run(() => openDoor());
  expect(await counted()).toEqual({ active: before.active + 1, invited: before.invited - 1 });
});

it("has one page of organizations, with all of them only for an administrator", async () => {
  const [oat, rye] = [await invite("oat"), await invite("rye")];
  const guest = await local.visitor({ email: "guest@pakshi-installation.example" });
  expect(await guest.run(() => openDoor())).toMatchObject({ signedIn: true });
  expect(await guest.run(() => openOrganizations())).toEqual([]);
  await join(rye, "oat@example.com", "member");
  expect(await oat.visitor.run(() => openOrganizations())).toMatchObject([
    { name: "Organization of oat", role: "owner", people: 1, sites: 1, otherOwners: [] },
    { name: "Organization of rye", role: "member", people: 2, otherOwners: ["rye"] },
  ]);
  const own = await draw(oat.visitor, "/organizations");
  expect(own.text).toContain("You own this organization.");
  expect(own.text).not.toContain("New organization");
  const all = await draw(ada, "/organizations");
  expect(all.text).toMatch(/Organization of oat .+Organization of rye /u);
  expect(all.text).toContain("New organization");
});

it("finds what was done to somebody, and what happened in their organization", async () => {
  const teal = await invite("teal");
  const invitation = {
    email: "finch@example.com",
    organization: teal.organizationId,
    role: "owner",
  } as const;
  expect(await ada.run(() => inviteAnybody(invitation))).toMatchObject({ ok: true });
  const find = async (asked: {
    search?: string;
    organization?: string;
    area?: "people" | "sites";
  }) => {
    const { items } = await ada.run(() => readDeeds(asked));
    return items.map(({ what, about, project }) => [what, about ?? project].join(" "));
  };
  const invited = "person.invited finch@example.com";
  expect(await find({ search: "Finch@", area: "people" })).toEqual([invited]);
  expect(await find({ search: "organization of teal" })).toContain(invited);
  expect(await find({ organization: teal.organizationId })).toEqual(
    expect.arrayContaining([invited, "site.made teal-site"]),
  );
  expect(await find({ organization: teal.organizationId, area: "sites" })).toEqual([
    "site.made teal-site",
  ]);
});
