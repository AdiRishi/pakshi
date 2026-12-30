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

it("does not offer or assign ordinary reference targets in the staff client", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const ana = await openAsColleague(owner, "Ana", "reader");
  const { id } = await ana.call("staff.me", {});
  await owner.call("records.create", {
    collection: directory,
    id: "syd",
    values: { name: "Sydney" },
  });
  const admin = await withApp(owner);
  const list = () => owner.call("staff.assignments", { id });
  const before = await list();
  expect(before.directories).toEqual([]);
  for (const target of ["syd", null])
    await expect(
      admin.call("staff.save_assignments", {
        id,
        directory,
        revision: before.revision,
        assignments: [{ target, role: "manager" }],
      }),
    ).rejects.toMatchObject({ code: "not_found" });
  expect(await list()).toEqual(before);
  expect((await ana.call("staff.me", {})).permissions).toEqual(["requests.read"]);
});
