import { expect, it } from "vitest";

import { openDoor } from "../../src/pages/frame";
import {
  endOrganization,
  newOrganization,
  openOne,
  openOrganizations,
} from "../../src/pages/people";
import { findAnything } from "../../src/pages/sites";
import { begin } from "../../src/people/beginning";
import { local, named, openInstallation } from "../cloud";
import { draw } from "../draw";

const visitor = await local.visitor();
await Promise.all([visitor.run(() => openDoor()), visitor.run(begin)]);
const { visitor: ada, id } = await openInstallation();

it("appoints the administrator once without an organization when the first request and scheduled job coincide", async () => {
  expect(await ada.run(() => openOne({ id }))).toMatchObject({
    email: named,
    isAdministrator: true,
    organizations: [],
  });
  expect((await local.emails()).filter(({ to }) => to === named)).toHaveLength(1);
  expect(await ada.run(() => openOrganizations())).toEqual([]);
  expect((await draw(ada, "/sites")).html).toContain('href="/organizations"');
  expect((await draw(ada, "/organizations")).text).toContain("New organization");
  expect((await draw(ada, "/installation")).html).toContain('href="/organizations"');
});

it("lets only administrators find people before the first organization exists", async () => {
  const email = "guest@pakshi-installation.example";
  const guest = await local.visitor({ email });
  expect(await guest.run(() => openDoor())).toMatchObject({ signedIn: true });
  expect(await guest.run(() => openOrganizations())).toEqual([]);
  const search = () => findAnything({ search: email });
  expect(await ada.run(search)).toMatchObject({ people: [{ email }] });
  expect(await guest.run(search)).toEqual({ sites: [], people: [] });
});

it("lets an administrator delete the last empty organization", async () => {
  await ada.run(() => newOrganization({ name: "Design" }));
  const [organization] = await ada.run(() => openOrganizations());
  expect.assert(organization);
  expect(await ada.run(() => endOrganization({ id: organization.id }))).toMatchObject({ ok: true });
  expect(await ada.run(() => openOrganizations())).toEqual([]);
});
