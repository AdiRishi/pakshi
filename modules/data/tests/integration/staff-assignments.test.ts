import type { InputOf, OperationsOf } from "@repo/module/contract";
import { answerTo } from "@repo/module/runtime";
import { team } from "@repo/staff/contract";
import { refuseAssigned, staffModule } from "@repo/staff/runtime";
import { expect, it } from "vitest";

import { records } from "../../src/contract/index.ts";
import { openSite, siteOf } from "../site.ts";

const directory = "branches";
const branches = { made: "records", fields: { name: { kind: "text" } } } as const;
const site = siteOf(
  {
    branches,
    requests: {
      staffScope: "branchId",
      made: "records",
      fields: {
        branchId: { kind: "reference", to: directory },
        subject: { kind: "text" },
        approved: { kind: "boolean", default: false, staff: "read" },
      },
    },
  },
  {
    permissions: { "requests.approve": "Approve requests" },
    roles: {
      manager: { label: "Manager", can: ["requests.read", "requests.approve"] },
      reader: { label: "Reader", can: ["requests.read"] },
    },
  },
);
const sydney = { target: "syd", role: "manager" };
const perth = { target: "per", role: "reader" };

async function openDesk() {
  const desk = await openSite(site, undefined, [
    {
      ...staffModule,
      answers: [answerTo(records, "removed", refuseAssigned)],
    },
  ]);
  await desk.rows(`INSERT INTO staff_users (id, name, email, emailVerified, createdAt, updatedAt, role, getsEmails)
    VALUES ('asha', 'Asha', 'asha@example.com', 1, 0, 0, 'owner', 1),
           ('ana', 'Ana', 'ana@example.com', 1, 0, 0, 'reader', 1)`);
  const add = (id: string, name: string) =>
    desk.staff("records.create", { collection: directory, id, values: { name } });
  const branch = await add("syd", "Sydney");
  await add("per", "Perth");
  const admin = desk.asking<OperationsOf<typeof team>>();
  const id = "ana";
  const list = () => admin("staff.assignments", { id });
  const save = async (assignments: InputOf<typeof team, "save_assignments">["assignments"]) =>
    admin("staff.save_assignments", {
      id,
      directory,
      revision: (await list()).revision,
      assignments,
    });
  return { desk, add, branch, list, save };
}

it("keeps two separate branch roles without changing the record version", async () => {
  const { desk, branch, save, list } = await openDesk();
  const before = await list();
  expect(before.assignments).toEqual([]);
  await save([sydney, perth]);
  const after = await list();
  expect(after.revision).not.toBe(before.revision);
  expect(after.assignments).toEqual([
    { directory, ...perth },
    { directory, ...sydney },
  ]);
  const { record } = await desk.staff("records.open", { collection: directory, id: "syd" });
  expect(record.version).toBe(branch.version);
  for (const forever of [false, true]) {
    await expect(
      desk.staff("records.delete", { collection: directory, id: "syd", forever }),
    ).rejects.toMatchObject({ code: "in_use" });
  }
  await save([perth]);
  await desk.staff("records.delete", { collection: directory, id: "syd", forever: false });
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
  const { desk, save, add, list } = await openDesk();
  const all = { target: null, role: "manager" };
  await save([all]);
  await add("mel", "Melbourne");
  expect((await list()).assignments).toEqual([{ directory, ...all }]);
  await desk.release({
    ...site,
    collections: { offices: { ...branches, label: "Branches" }, requests: branches },
  });
  expect((await list()).assignments).toEqual([]);
  await desk.release(site);
  expect((await list()).assignments).toEqual([]);
});

it("does not replace a site's removed Manager with the more powerful starter role", async () => {
  const { desk, save, list } = await openDesk();
  await save([sydney, perth]);
  await desk.release({ ...site, roles: { reader: { label: "Reader", can: ["requests.read"] } } });
  expect((await list()).assignments).toEqual([{ directory, ...perth }]);
});

it("lists only affected collections and retires grants when the last scope goes away", async () => {
  const { desk, save, list } = await openDesk();
  const appointments = {
    made: "records",
    staffScope: "officeId",
    fields: { officeId: { kind: "reference", to: "branches" } },
  } as const;
  const sites = { ...site.collections, appointments };
  await desk.release({ ...site, collections: sites });
  expect((await list()).directories).toEqual([
    { directory, collections: ["requests", "appointments"] },
  ]);
  await save([sydney, perth]);
  const ordinary = { made: "records", fields: appointments.fields } as const;
  await desk.release({ ...site, collections: { ...sites, requests: ordinary } });
  expect(await list()).toMatchObject({
    directories: [{ directory, collections: ["appointments"] }],
    assignments: [
      { directory, ...perth },
      { directory, ...sydney },
    ],
  });
  await desk.release({
    ...site,
    collections: { branches, appointments: ordinary, requests: ordinary },
  });
  expect(await list()).toMatchObject({ directories: [], assignments: [] });
  await desk.release(site);
  expect((await list()).assignments).toEqual([]);
});
