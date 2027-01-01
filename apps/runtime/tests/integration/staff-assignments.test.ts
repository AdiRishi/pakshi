import { expect, it } from "vitest";

import {
  askAsSite,
  join,
  openAsColleague,
  openAsOwner,
  openSite,
  settle,
  siteOf,
  withApp,
} from "../support/studio.ts";

const directory = "branches";
const branches = { made: "records", fields: { name: { kind: "text" } } } as const;
const requests = {
  made: "records",
  fields: {
    branchId: { kind: "reference", to: directory },
    subject: { kind: "text" },
    approved: { kind: "boolean", default: false, staff: "read" },
  },
} as const;
const site = siteOf({
  collections: { branches, requests },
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

async function replacing() {
  const release = await openSite({
    ...site,
    collections: { branches, requests: { ...requests, staffScope: "branchId" } },
    roles: {
      manager: { label: "Manager", can: ["requests.edit"] },
      reader: { label: "Reader", can: ["requests.read"] },
    },
  });
  const owner = await openAsOwner();
  const ana = await openAsColleague(owner, "Ana", "reader");
  const { id, email } = await ana.call("staff.me", {});
  const admin = await withApp(owner);
  for (const [id, name] of [
    ["syd", "Sydney"],
    ["per", "Perth"],
    ["mel", "Melbourne"],
  ] as const)
    await owner.call("records.create", { collection: directory, id, values: { name } });
  const { revision } = await owner.call("staff.assignments", { id });
  const link = await admin.call("staff.replace", {
    source: { kind: "member", id, email, role: "reader" },
    email,
    role: "reader",
    revision,
    assignments: [
      { directory, target: "syd", role: "manager" },
      { directory, target: "per", role: "reader" },
    ],
  });
  await settle();
  return { owner, link, release };
}

it("grants the replacement edit access in Sydney, read access in Perth and none in Melbourne", async () => {
  const { link, release } = await replacing();
  const collection = "requests";
  const changes = ["syd", "per", "mel"].map((id) => ({
    change: "create",
    collection,
    id,
    values: { branchId: id, subject: "Visits" },
  }));
  expect(
    await (await askAsSite("data.write", { changes }, null, null, release)).json(),
  ).toHaveProperty("ok");
  const ana = await join(link.url, "Ana");
  const open = (id: string) => ana.call("records.open", { collection, id });
  const edit = (id: string, version: string) =>
    ana.call("records.change", {
      collection,
      id,
      version,
      values: { subject: "Tours" },
    });
  await edit("syd", (await open("syd")).record.version);
  expect((await open("syd")).record.values.subject).toBe("Tours");
  await expect(edit("per", (await open("per")).record.version)).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(open("mel")).rejects.toMatchObject({ code: "not_found" });
});

it("refuses the entire invitation if a reviewed branch was deleted before acceptance", async () => {
  const { owner, link } = await replacing();
  await owner.call("records.delete", { collection: directory, id: "per", forever: false });
  await expect(join(link.url, "Ana")).rejects.toMatchObject({ code: "not_found" });
  expect(await owner.call("staff.list", {})).toMatchObject({
    members: [{ name: "Olga" }],
    invitations: [{ email: "ana@site.example", isReplacement: true }],
  });
});
