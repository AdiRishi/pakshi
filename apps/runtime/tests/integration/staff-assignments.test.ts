import type { Input, StaffCall } from "@repo/staff-client";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf, withApp } from "../support/studio.ts";

const directory = "branches";
const branches = { made: "records", fields: { name: { kind: "text" } } } as const;
const site = siteOf({
  collections: {
    branches,
    requests: {
      made: "records",
      fields: {
        branchId: { kind: "reference", to: directory },
        subject: { kind: "text" },
        approved: { kind: "boolean", default: false, staff: "read" },
      },
    },
  },
  permissions: { "requests.approve": "Approve requests" },
  roles: {
    manager: { label: "Manager", can: ["requests.read", "requests.approve"] },
    reader: { label: "Reader", can: ["requests.read"] },
  },
});
const sydney = { target: "syd", role: "manager" };
const perth = { target: "per", role: "reader" };

async function openDesk() {
  await openSite(site);
  const owner = await openAsOwner();
  const add = (id: string, name: string) =>
    owner.call("records.create", { collection: directory, id, values: { name } });
  const branch = await add("syd", "Sydney");
  await add("per", "Perth");
  const ana = await openAsColleague(owner, "Ana", "reader");
  const id = (await ana.call("staff.me", {})).id;
  const list = () => owner.call("staff.assignments", { id });
  const admin = await withApp(owner);
  const save = async (assignments: Input<StaffCall, "staff.save_assignments">["assignments"]) =>
    admin.call("staff.save_assignments", {
      id,
      directory,
      revision: (await list()).revision,
      assignments,
    });
  return { owner, ana, add, branch, list, save };
}

it("keeps two branch roles separate from the site role and the record version", async () => {
  const { ana, owner, branch, save, list } = await openDesk();
  const before = await list();
  expect(before.assignments).toEqual([]);
  await save([sydney, perth]);
  const after = await list();
  expect(after.revision).not.toBe(before.revision);
  expect(after.assignments).toEqual([
    { directory, ...perth },
    { directory, ...sydney },
  ]);
  expect((await ana.call("staff.me", {})).permissions).toEqual(["requests.read"]);
  const { record } = await owner.call("records.open", { collection: directory, id: "syd" });
  expect(record.version).toBe(branch.version);
  for (const forever of [false, true]) {
    await expect(
      owner.call("records.delete", { collection: directory, id: "syd", forever }),
    ).rejects.toMatchObject({ code: "in_use" });
  }
  await save([perth]);
  await owner.call("records.delete", { collection: directory, id: "syd", forever: false });
  await expect(save([sydney])).rejects.toMatchObject({ code: "not_found" });
  expect((await list()).assignments).toEqual([{ directory, ...perth }]);
});

it("rejects a missing target, a duplicate target and mixed All without changing the grants", async () => {
  const { save, list } = await openDesk();
  const before = await list();
  await expect(save([{ ...sydney, target: "Sydney" }])).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(save([sydney, { ...sydney, role: "reader" }])).rejects.toMatchObject({
    code: "duplicate",
  });
  await expect(save([perth, { target: null, role: "manager" }])).rejects.toMatchObject({
    code: "invalid",
  });
  expect(await list()).toEqual(before);
});

it("keeps All as one grant as new branches open and retires it when the directory goes away", async () => {
  const { save, add, list } = await openDesk();
  const all = { target: null, role: "manager" };
  await save([all]);
  await add("mel", "Melbourne");
  expect((await list()).assignments).toEqual([{ directory, ...all }]);
  await openSite({
    ...site,
    collections: { offices: { ...branches, label: "Branches" }, requests: branches },
  });
  expect((await list()).assignments).toEqual([]);
  await openSite(site);
  expect((await list()).assignments).toEqual([]);
});

it("does not replace a site's removed Manager with the more powerful starter role", async () => {
  const { save, list } = await openDesk();
  await save([sydney, perth]);
  await openSite({ ...site, roles: { reader: { label: "Reader", can: ["requests.read"] } } });
  expect((await list()).assignments).toEqual([{ directory, ...perth }]);
});

it("keeps a directory Owner grant out of site administration and other staff profiles", async () => {
  const { owner, ana, save, list } = await openDesk();
  const ben = await openAsColleague(owner, "Ben", "reader");
  const id = (await ben.call("staff.me", {})).id;
  await save([{ target: null, role: "owner" }]);
  expect((await list()).assignments).toEqual([{ directory, target: null, role: "owner" }]);
  expect((await owner.call("staff.assignments", { id })).assignments).toEqual([]);
  expect((await ana.call("staff.me", {})).permissions).toEqual(["requests.read"]);
  await expect(ana.call("staff.list", {})).rejects.toMatchObject({ code: "not_allowed" });
});
