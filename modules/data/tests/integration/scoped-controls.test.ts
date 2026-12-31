import { watched } from "@repo/testing/watched-storage";
import { assert, expect, it } from "vitest";

import { business, first, listing, openDesk, perth, sydney } from "../desk.ts";

const collection = "requests";
const choices = { collection, language: "en", to: "branches", search: null, forCreate: true };
const editor = { target: "syd", role: "editor" };
const noEdits = { change: false, delete: false };
const edits = { change: true, delete: true };

it("shows assigned collections without granting collection-wide edits or directory access", async () => {
  const { ask, assign, admin, desk, signInAs } = await openDesk();
  await admin("staff.save_role", {
    id: "desk",
    label: "Desk",
    can: ["requests.edit", "notices.edit"],
  });
  await assign("ana", [editor, perth]);
  const ana = await signInAs("ana");
  const { collections } = await desk.staff("studio.open", {}, ana);
  const byName = new Map(collections.map((one) => [one.name, one]));
  expect(byName.has("branches")).toBe(false);
  const requests = byName.get(collection);
  expect(requests).toMatchObject({
    staffScope: "branchId",
    can: { create: true, ...noEdits },
    canOnSome: edits,
    fields: { approved: { staff: "read" }, fee: { staff: "read" } },
  });
  expect(requests?.fields).not.toHaveProperty("note");
  expect(byName.get("appointments")).toMatchObject({
    can: { create: false, ...noEdits },
    canOnSome: noEdits,
  });
  const notices = byName.get("notices");
  expect(notices?.can).toMatchObject({ create: true, ...edits });
  expect(notices).not.toHaveProperty("staffScope");
  const { record } = await desk.staff(
    "records.open",
    { collection: "notices", id: "reminder" },
    ana,
  );
  expect(record).not.toHaveProperty("can");
  await assign("ana", []);
  expect(await ask("studio.open", {})).toMatchObject({
    ok: { collections: [{ name: "notices" }] },
  });
});

it("respects a read-only destination field even when an assignment allows editing", async () => {
  const { ask, assign, desk, definition } = await openDesk();
  const requests = definition.collections.requests;
  assert.isDefined(requests);
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      requests: {
        ...requests,
        fields: {
          ...requests.fields,
          branchId: { kind: "reference", to: "branches", staff: "read" },
        },
      },
    },
  });
  await assign("ana", [editor]);
  expect(await ask("studio.open", {})).toMatchObject({
    ok: {
      collections: expect.arrayContaining([
        expect.objectContaining({
          name: collection,
          can: expect.objectContaining({ create: false }),
          canOnSome: edits,
        }),
      ]),
    },
  });
  expect(await ask("records.choices", choices)).toEqual({ ok: [] });
});

it("keeps action, edit and read rights separate on the saved destination", async () => {
  const { ask, assign } = await openDesk();
  await assign("ana", [
    sydney,
    { target: "per", role: "editor" },
    { target: "mel", role: "reader" },
  ]);
  expect(await ask("records.list", listing)).toMatchObject({
    ok: {
      items: [
        { id: "drama", can: noEdits, actions: [] },
        { id: "music", can: noEdits, actions: [] },
        { id: "dance", can: edits, actions: [] },
        { id: "art", can: noEdits, actions: ["approve"] },
      ],
    },
  });
  const open = () => ask("records.open", { collection, id: "dance" });
  expect(await open()).toMatchObject({
    ok: {
      record: { can: edits, values: { branchId: "per" } },
      titles: [{ collection: "branches", id: "per", title: "Perth" }],
    },
  });
  await assign("ana", [sydney, perth]);
  expect(await open()).toMatchObject({ ok: { record: { can: noEdits } } });
});

it("keeps deleted rows readable but offers restore only with current edit rights", async () => {
  const { ask, assign, desk } = await openDesk();
  await assign("ana", [editor, perth]);
  await desk.write(
    ["dance", "art"].map((id) => ({
      change: "delete",
      collection,
      id,
      forever: false,
      if: null,
    })),
    business,
  );
  const deleted = await ask("records.list", { ...listing, show: "deleted" });
  expect(deleted).toMatchObject({
    ok: {
      items: expect.arrayContaining([
        expect.objectContaining({ id: "art", can: { change: false, delete: true } }),
        expect.objectContaining({ id: "dance", can: noEdits }),
      ]),
    },
  });
  await assign("ana", [sydney]);
  expect(await ask("records.open", { collection, id: "art" })).toMatchObject({
    ok: { record: { can: noEdits, actions: [] } },
  });
});

it("offers a sole writable destination without losing reader choices or retaining revoked rights", async () => {
  const { ask, assign } = await openDesk();
  await assign("ana", [editor, perth]);
  expect(await ask("records.choices", choices)).toEqual({ ok: [{ id: "syd", title: "Sydney" }] });
  expect(await ask("records.choices", { ...choices, search: "Perth" })).toEqual({ ok: [] });
  expect(await ask("records.choices", { ...choices, search: "Perth", forCreate: false })).toEqual({
    ok: [{ id: "per", title: "Perth" }],
  });
  expect(
    await ask("records.create", {
      collection,
      id: "new",
      values: { subject: "Swim", seats: 2, branchId: "syd" },
    }),
  ).toMatchObject({ ok: { can: edits, values: { branchId: "syd" } } });
  await assign("ana", [sydney, perth]);
  expect(await ask("records.choices", choices)).toEqual({ ok: [] });
});

it("shows the newest fifty choices for All and finds older destinations by title", async () => {
  let reads = 0;
  const { desk, ask, assign } = await openDesk((storage) =>
    watched(storage, {
      after({ rowsRead }) {
        reads += rowsRead;
      },
    }),
  );
  await desk.rows(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 4096)
    INSERT INTO records_branches (id, version, created_at, updated_at, "name:text")
    SELECT printf('%04d', i), 'v', ? + i, ? + i, 'Office ' || i FROM n`,
    first,
    first,
  );
  await assign("ana", [editor, perth]);
  expect(await ask("records.choices", choices)).toEqual({ ok: [{ id: "syd", title: "Sydney" }] });
  await assign("ana", [{ target: null, role: "editor" }]);
  reads = 0;
  expect(await ask("records.open", { collection, id: "art" })).toMatchObject({
    ok: { record: { can: edits } },
  });
  expect(await ask("records.list", listing)).toMatchObject({ ok: { total: 4 } });
  const page = await ask("records.choices", choices);
  expect(page).toHaveProperty("ok.length", 50);
  expect(page).toHaveProperty("ok.0", { id: "4096", title: "Office 4096" });
  expect(reads).toBeGreaterThan(0);
  expect(reads).toBeLessThan(500);
  expect(await ask("records.choices", { ...choices, search: "Syd" })).toEqual({
    ok: [{ id: "syd", title: "Sydney" }],
  });
});
