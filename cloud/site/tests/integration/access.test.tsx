import { expect, it, onTestFinished } from "vitest";

import { listReleased } from "../../src/installation/runtimes";
import { openDoor } from "../../src/pages/frame";
import { readDeeds } from "../../src/pages/installation";
import {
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

it("calls somebody invited until they open the website, and again after a removal", async () => {
  const { organizationId } = await invite("pine");
  const email = "wren@elsewhere.example";
  const invitation = { email, organization: organizationId, role: "member" } as const;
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
  const invitation = {
    email: "robin@example.com",
    organization: fern.organizationId,
    role: "member",
  } as const;
  expect(await ada.run(() => inviteAnybody(invitation))).toMatchObject({ ok: true });
  const { accountId: id } = await local.visitor({ email: invitation.email });
  expect.assert(id);
  const page = await draw(ada, `/people/${id}`);
  expect(page.text).toMatch(/they can deploy 1 site.+Organization of fern.+fern-site.+Member/u);
  expect(page.text).not.toMatch(/moss|Remove from/u);
  expect((await draw(fern.visitor, `/people/${id}`)).text).toContain("This page isn&#x27;t here");
  await expect(
    moss.visitor.run(() => openOrganization({ id: fern.organizationId })),
  ).rejects.toBeDefined();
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
  const open = "the Studio of elder-site, which hasn&#x27;t responded yet";
  expect((await draw(ada, "/people/removed")).text).toMatch(
    new RegExp(`heron@example.com .+${open}.+Removal in progress`, "u"),
  );
  expect((await draw(ada, `/people/${id}`)).text).toContain(open);
  recover();
  await local.advance("2 minutes");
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
  expect((await draw(ada, "/installation")).text).toMatch(
    /1 item needs attention.+has stopped.+The update failed for birch-site.+Next steps/u,
  );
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
  expect(await find({ search: "organization of teal" })).toEqual([invited]);
  expect(await find({ organization: teal.organizationId })).toEqual([
    invited,
    "site.made teal-site",
  ]);
  expect(await find({ organization: teal.organizationId, area: "sites" })).toEqual([
    "site.made teal-site",
  ]);
});
