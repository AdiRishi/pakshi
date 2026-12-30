import { watched } from "@repo/testing/watched-storage";
import { assert, expect, it } from "vitest";

import { asked, business, first, listing, openDesk, perth, sydney } from "../desk.ts";
import { linkOf } from "../site.ts";

it("pages only the member's records and narrows a stale cursor after revocation", async () => {
  const { desk, ana, assign, ask } = await openDesk();
  expect(await ask("staff.me", {})).toMatchObject({ ok: { permissions: ["notices.read"] } });
  expect(await ask("records.list", listing)).toMatchObject({
    ok: { items: [{ id: "music" }, { id: "dance" }, { id: "art" }], total: 3 },
  });
  const one = { ...listing, limit: 1 };
  const page = await desk.staff("records.list", one, ana);
  expect(page).toMatchObject({ items: [{ id: "music" }], total: 3 });
  assert.isNotNull(page.nextCursor);
  expect(await ask("records.list", { ...listing, orderBy: [["createdAt", "asc"]] })).toMatchObject({
    ok: { items: [{ id: "art" }, { id: "dance" }, { id: "music" }] },
  });
  await assign("ana", [sydney]);
  expect(await ask("records.list", { ...one, cursor: page.nextCursor })).toMatchObject({
    ok: { items: [{ id: "art" }], total: 2, nextCursor: null },
  });
  expect(await ask("records.list", { ...listing, collection: "notices" })).toMatchObject({
    ok: { items: [{ id: "reminder" }] },
  });
});

it("requires an assignment for this collection even for the owner and denies unsupported calls", async () => {
  const { ask, signInAs, assign } = await openDesk();
  const denied = { refused: { code: "not_allowed" } };
  expect(await ask("records.list", { ...listing, collection: "appointments" })).toMatchObject(
    denied,
  );
  await signInAs("ben");
  expect(await ask("records.list", { ...listing, collection: "appointments" })).toMatchObject({
    ok: { items: [{ id: "visit" }] },
  });
  await signInAs("asha");
  expect(await ask("records.list", listing)).toMatchObject(denied);
  expect(
    await ask("staff.save_assignments", {
      id: "asha",
      directory: "branches",
      assignments: [sydney],
      revision: "old",
    }),
  ).toMatchObject({ refused: { code: "second_step" } });
  await assign("asha", [sydney, perth]);
  expect(await ask("records.list", listing, "reader")).toMatchObject({
    ok: { items: [{ id: "dance" }] },
  });
  expect(
    await ask("records.delete", { collection: "requests", id: "art", forever: false }),
  ).toMatchObject(denied);
  expect(await ask("records.export", asked)).toMatchObject(denied);
  expect(
    await ask(
      "staff.delete_view",
      { list: { operation: "records.list", collection: "requests" }, id: "queue" },
      "reader",
    ),
  ).toMatchObject(denied);
});

it("never grants site permissions or money visibility through a directory role", async () => {
  const { ask, assign } = await openDesk();
  await assign("ana", [{ target: "syd", role: "owner" }]);
  expect(await ask("staff.list", {})).toMatchObject({ refused: { code: "not_allowed" } });
  expect(await ask("records.open", { collection: "requests", id: "art" })).toMatchObject({
    ok: { record: { values: { fee: { $money: null } } } },
  });
  expect(await ask("records.list", { ...listing, collection: "branches" })).toMatchObject({
    refused: { code: "not_allowed" },
  });
});

it("makes inaccessible links indistinguishable from missing ones and scopes deleted records", async () => {
  const { ask, desk } = await openDesk();
  const open = (id: string) => ask("records.open", { collection: "requests", id });
  const dance = await open("dance");
  expect(dance).toMatchObject({
    ok: { record: { id: "dance", values: { subject: "Perth dance", fee: { $money: null } } } },
  });
  expect(dance).not.toHaveProperty("ok.record.values.note");
  const missing = await open("gone");
  expect(missing).toMatchObject({ refused: { code: "not_found" } });
  expect(await open("drama")).toEqual(missing);
  await desk.write(
    ["dance", "drama"].map((id) => ({
      change: "delete",
      collection: "requests",
      id,
      forever: false,
      if: null,
    })),
    business,
  );
  expect(await ask("records.list", { ...listing, show: "deleted" })).toMatchObject({
    ok: { items: [{ id: "dance" }], total: 1 },
  });
  expect(await open("drama")).toEqual(missing);
});

it("applies scope outside OR filters before projection, counts and sums", async () => {
  const { desk, ana } = await openDesk();
  const collection = "requests";
  const where = { or: [{ approved: false }, { branchId: "mel" }] };
  expect(await desk.count(collection, {}, business)).toBe(4);
  expect(await desk.count(collection, { where }, ana)).toBe(2);
  expect(await desk.list(collection, { where, select: ["subject"], total: true }, ana)).toEqual({
    items: [
      { id: "dance", subject: "Perth dance" },
      { id: "art", subject: "Sydney art" },
    ],
    total: 2,
    nextCursor: null,
  });
  expect(await desk.tally({ collection, by: ["approved"], sum: "seats" }, ana)).toEqual([
    { group: { approved: false }, count: 2, sum: 3 },
    { group: { approved: true }, count: 1, sum: 3 },
  ]);
});

it("does not accept a private link or copied grants as staff access", async () => {
  const { desk, ana } = await openDesk();
  const collection = "requests";
  expect(await desk.get(collection, "drama", {}, ana)).toBeNull();
  const record = await desk.get(collection, "drama", { withPrivate: true }, business);
  const { $link } = linkOf(record?.link);
  expect(await desk.get(collection, { link: $link.token }, {}, ana)).toBeNull();
  expect(
    await desk.call(
      "data.count",
      { collection, where: {}, language: null },
      {
        staff: null,
        pressedBy: {
          id: "ana",
          name: "Ana",
          press: "one",
          button: null,
          permissions: ["requests.read"],
          hasAuthenticator: false,
          passedSecondStep: false,
        },
      },
    ),
  ).toBe(0);
});

it("uses only live destinations even with an explicit All assignment", async () => {
  const { assign, desk, ask } = await openDesk();
  await assign("ana", [{ target: null, role: "reader" }]);
  expect(await ask("records.list", listing)).toMatchObject({ ok: { total: 4 } });
  await desk.rows("UPDATE records_branches SET deleted_at = 1 WHERE id = 'mel'");
  await desk.rows("DELETE FROM records_branches WHERE id = 'per'");
  expect(await ask("records.list", listing)).toMatchObject({
    ok: { items: [{ id: "music" }, { id: "art" }], total: 2 },
  });
});

it("applies the current assignments to a saved view", async () => {
  const { ask, assign } = await openDesk();
  const list = { operation: "records.list", collection: "requests" };
  const pending = { ...asked, where: { approved: false } };
  expect(
    await ask("staff.save_view", {
      list,
      id: "queue",
      name: "Pending",
      asked: pending,
      view: {},
      isCounted: true,
    }),
  ).toEqual({ ok: null });
  expect(await ask("staff.views", { list })).toMatchObject({
    ok: [{ asked: pending, problem: null }],
  });
  expect(await ask("records.list", { ...listing, ...pending })).toMatchObject({ ok: { total: 2 } });
  await assign("ana", [sydney]);
  expect(await ask("records.list", { ...listing, ...pending })).toMatchObject({
    ok: { items: [{ id: "art" }], total: 1 },
  });
  await assign("ana", []);
  expect(await ask("staff.views", { list })).toMatchObject({ refused: { code: "not_allowed" } });
});

it("omits unassigned matches in global and collection search", async () => {
  const { ask } = await openDesk();
  expect(await ask("find.everything", { words: "dance" })).toMatchObject({
    ok: expect.arrayContaining([
      expect.objectContaining({ items: [expect.objectContaining({ title: "Perth dance" })] }),
    ]),
  });
  expect(await ask("find.everything", { words: "drama" })).toMatchObject({
    ok: [
      { hasFailed: false, items: [] },
      { hasFailed: false, items: [] },
    ],
  });
  expect(await ask("records.list", { ...listing, search: "drama" })).toMatchObject({
    ok: { items: [], total: 0 },
  });
});

it("counts waiting records and dates only where the member can edit", async () => {
  const { ask, signInAs } = await openDesk();
  expect(await ask("attention.waiting", {})).toEqual({ ok: [] });
  await signInAs("ben");
  expect(await ask("attention.waiting", {})).toMatchObject({
    ok: [{ count: 1, oldest: first + 1000, newest: first + 1000 }],
  });
  expect(await ask("attention.list", {})).toMatchObject({ ok: [{ count: 1, at: first + 1000 }] });
});

it("keeps hidden fields and money out of scoped projections, filters and sums", async () => {
  const { desk, ana, ask } = await openDesk();
  const record = await desk.get("requests", "art", {}, ana);
  expect(record).toMatchObject({ subject: "Sydney art" });
  expect(record).not.toHaveProperty("note");
  expect(record).not.toHaveProperty("fee");
  await expect(desk.list("requests", { select: ["note"] }, ana)).rejects.toMatchObject({
    code: "invalid",
  });
  await expect(desk.tally({ collection: "requests", sum: "fee" }, ana)).rejects.toMatchObject({
    code: "invalid",
  });
  expect(await ask("records.list", { ...listing, orderBy: [["fee", "desc"]] })).toMatchObject({
    refused: { code: "not_allowed" },
  });
});

it("drops a role's old rights even when the request and assignment are unchanged", async () => {
  const { desk, ana, ask, admin } = await openDesk();
  await admin("staff.save_role", { id: "reader", label: "Reader", can: ["notices.read"] });
  expect(await desk.get("requests", "dance", {}, ana)).toBeNull();
  expect(await ask("records.list", listing)).toMatchObject({
    ok: { items: [{ id: "music" }, { id: "art" }], total: 2 },
  });
});

it("rechecks access after yielding between pieces of a search", async () => {
  let scanning = false;
  const { desk, ask } = await openDesk((storage) =>
    watched(storage, {
      after({ rowsRead }) {
        if (!scanning || rowsRead < 100) return;
        scanning = false;
        storage.sql.exec("DELETE FROM staff_assignments WHERE staff_id = 'ana' AND target = 'per'");
      },
    }),
  );
  await desk.rows(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 256)
    INSERT INTO records_requests (id, version, created_at, updated_at, "branch_id:reference:branches", "subject:text")
    SELECT printf('%04d', i), 'v', i, i, 'syd', 'Art' FROM n`);
  await desk.rows("UPDATE records_requests SET rowid = 21000 WHERE id = 'drama'");
  scanning = true;
  expect(await ask("records.list", { ...listing, search: "da" })).toMatchObject({
    ok: { items: [], total: 0 },
  });
  expect(scanning).toBe(false);
});

it("counts a small assigned branch without reading the larger branch", async () => {
  let reads = 0;
  const { desk, ana } = await openDesk((storage) =>
    watched(storage, {
      after({ rowsRead }) {
        reads += rowsRead;
      },
    }),
  );
  await desk.rows(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 4096)
    INSERT INTO records_requests (id, version, created_at, updated_at, "branch_id:reference:branches")
    SELECT printf('%04d', i), 'v', i, i, 'mel' FROM n`);
  reads = 0;
  expect(await desk.count("requests", {}, ana)).toBe(3);
  expect(reads).toBeGreaterThan(0);
  expect(reads).toBeLessThan(100);
});
