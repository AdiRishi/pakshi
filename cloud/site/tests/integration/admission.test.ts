import { NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { checkCode } from "../../src/blocks/sign-in-actions";
import { openDoor } from "../../src/pages/frame";
import { addMember, newOrganization, openOrganizations } from "../../src/pages/people";
import { createSite, findAnything } from "../../src/pages/sites";
import { accept, local, login, named, openInstallation, signInCode, sitesOf } from "../cloud";
import { draw } from "../draw";

it("keeps the only organization's site private after a colleague accepts the invitation", async () => {
  const { visitor: ada } = await openInstallation();
  await ada.run(() => newOrganization({ name: "Design" }));
  const organizations = await ada.run(() => openOrganizations());
  expect(organizations).toMatchObject([{ name: "Design", people: 1 }]);
  const [organization] = organizations;
  expect.assert(organization);
  const project = "gallery";
  expect(
    await ada.run(() =>
      createSite({ organization: organization.id, name: project, visitors: "asia" }),
    ),
  ).toMatchObject({ ok: true });

  const email = "reader@pakshi-installation.example";
  const visitor = await local.visitor();
  const code = await signInCode(visitor, email);
  expect.assert(code);
  await visitor.run(() => checkCode({ code, returnTo: "/sites" }));
  for (let visit = 0; visit < 2; visit++) {
    expect(await visitor.run(() => openDoor())).toMatchObject({ signedIn: true });
    expect(await visitor.run(() => openOrganizations())).toEqual([]);
    expect(await sitesOf(visitor)).toEqual([]);
  }
  expect(await visitor.run(() => findAnything({ search: project }))).toEqual({
    sites: [],
    people: [],
  });
  expect(await visitor.run(() => newOrganization({ name: "Private studio" }))).toMatchObject({
    ok: false,
    code: "refused",
  });
  expect(await visitor.run(() => openOrganizations())).toEqual([]);
  const page = await draw(visitor, "/sites");
  expect(page.text).toContain("Ask an owner or an administrator");
  expect(page.text).not.toContain(named);
  expect((await draw(visitor, "/sites/gallery")).text).toContain("This page isn&#x27;t here");
  const { ask } = await login(visitor, "a laptop");
  const status = () => ask((cloud) => cloud.project.status({ params: { project } }));
  expect(await ask((cloud) => cloud.account.projects())).toEqual([]);
  await expect(status()).rejects.toThrow(NoProject);

  expect(
    await ada.run(() => addMember({ organization: organization.id, email, role: "member" })),
  ).toMatchObject({ ok: true });
  expect(await ask((cloud) => cloud.account.projects())).toEqual([]);
  await expect(status()).rejects.toThrow(NoProject);
  await accept(visitor, organization.id);
  expect(await sitesOf(visitor)).toEqual([]);
  await expect(status()).rejects.toThrow(NoProject);
});
