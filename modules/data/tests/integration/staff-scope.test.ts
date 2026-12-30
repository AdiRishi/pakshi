import { watched } from "@repo/testing/watched-storage";
import { expect, it } from "vitest";

import { scopeCounts } from "../../src/runtime.ts";
import { collection, openSite, siteOf, text } from "../site.ts";

const branches = collection("records", { name: text });
const branchId = { kind: "reference", to: "branches" } as const;
const requests = collection("records", { branchId, subject: text });
const ordinary = siteOf({ branches, requests });
const scoped = siteOf({ branches, requests: { ...requests, staffScope: "branchId" } });

it.each(["deleted", "missing", "held"])(
  "rechecks an unchanged reference to a %s directory record",
  async (state) => {
    const site = await openSite(ordinary);
    const { id } = await site.create("branches", { name: "Sydney" });
    await site.create("requests", { branchId: id, subject: "Art" });
    if (state === "deleted") await site.rows("UPDATE records_branches SET deleted_at = 1");
    if (state === "missing") await site.rows("DELETE FROM records_branches");
    if (state === "held")
      await site.rows(
        "UPDATE records_branches SET held_until = 1, held_by = 'me', payment_id = 'one'",
      );
    expect(await site.during(scopeCounts(ordinary, scoped))).toMatchObject([
      { total: 1, missing: 1 },
    ]);
    await expect(site.prepareRelease(scoped)).rejects.toMatchObject({
      code: "invalid",
      collection: "requests",
      fields: ["branchId"],
    });
  },
);

it("reports records without a destination and rechecks subsequent writes before the switch", async () => {
  const first = siteOf({
    branches,
    requests: collection("records", { branchId: { ...branchId, optional: true }, subject: text }),
  });
  const site = await openSite(first);
  const one = await site.create("requests", { subject: "Art" });
  await expect(site.prepareRelease(scoped)).rejects.toThrow(/requests\.branchId.*1 entry/u);
  const { id } = await site.create("branches", { name: "Sydney" });
  await site.update("requests", one.id, { branchId: id });
  const release = await site.prepareRelease(scoped);
  await site.update("requests", one.id, { branchId: null });
  await expect(site.activate(release)).rejects.toThrow(/requests\.branchId/u);
  expect(await site.get("requests", one.id)).toMatchObject({ branchId: null });
});

it("retains a renamed reference and reuses the directory index in creation order", async () => {
  const site = await openSite(ordinary);
  const { id } = await site.create("branches", { name: "Sydney" });
  const art = await site.create("requests", { branchId: id, subject: "Art" });
  const renamed = collection(
    "records",
    { officeId: { ...branchId, renamedFrom: "branchId" }, subject: text },
    { staffScope: "officeId" },
  );
  await site.release(siteOf({ branches, requests: renamed }));
  expect(await site.get("requests", art.id)).toBeNull();
  expect(await site.get("requests", art.id, {}, { staff: null })).toMatchObject({ officeId: id });
  const ordered = () =>
    site.rows(`EXPLAIN QUERY PLAN SELECT id FROM records_requests
    WHERE "branch_id:reference:branches" = 'syd' ORDER BY created_at, rowid`);
  expect(await ordered()).toEqual([
    expect.objectContaining({ detail: expect.stringMatching(/USING INDEX/u) }),
  ]);
  await site.release(
    siteOf({ branches, requests: { ...renamed, indexes: [["officeId", "createdAt"]] } }),
  );
  expect(
    await site.rows(`SELECT count(*) AS n FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'records_requests'
    AND sql LIKE '%branch_id:reference:branches%created_at%'`),
  ).toEqual([{ n: 1 }]);
});

it("checks a live destination on trusted intake and refuses to delete it while in use", async () => {
  const site = await openSite(scoped);
  const { id } = await site.create("branches", { name: "Sydney" }, { staff: null });
  const send = (branchId: string) =>
    site.create("requests", { branchId, subject: "Art" }, { staff: null });
  await expect(send("missing")).rejects.toMatchObject({ code: "invalid" });
  await send(id);
  await expect(site.delete("branches", id)).rejects.toMatchObject({ code: "in_use" });
});

it("invalidates a running preparation when a scanned destination disappears", async () => {
  let checking = false;
  const site = await openSite(ordinary, (storage) =>
    watched(storage, {
      after({ rowsRead, wrote }) {
        if (checking && wrote && rowsRead > 100) {
          checking = false;
          storage.sql.exec("UPDATE records_branches SET deleted_at = 1 WHERE id = 'syd'");
        }
      },
    }),
  );
  await site.rows(`INSERT INTO records_branches (id, version, created_at, updated_at, "name:text")
    VALUES ('syd', 'v', 1, 1, 'Sydney'), ('per', 'v', 1, 1, 'Perth')`);
  await site.rows(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 256)
    INSERT INTO records_requests (id, version, created_at, updated_at, "branch_id:reference:branches", "subject:text")
    SELECT printf('%04d', i), 'v', i, i, CASE i WHEN 1 THEN 'syd' ELSE 'per' END, 'Art' FROM n`);
  checking = true;
  await expect(site.prepareRelease(scoped)).rejects.toThrow(/changed during/u);
  await expect(site.prepareRelease(scoped)).rejects.toThrow(/requests.branchId.*missing/u);
});

it("requires a live directory even for a request held in the same payment", async () => {
  const site = await openSite(scoped);
  const payment = { accountId: null, paymentId: "one" };
  await expect(
    site.hold(
      [
        { ...payment, collection: "branches", id: "syd", values: { name: "Sydney" } },
        {
          ...payment,
          collection: "requests",
          id: "one",
          values: { branchId: "syd", subject: "Art" },
        },
      ],
      site.clock.now + 10000,
      "guest",
    ),
  ).rejects.toMatchObject({ code: "invalid", fields: ["branchId"] });
});

it("counts two moves between valid branches even when each branch still has one record", async () => {
  const fields = { branchId, destination: branchId };
  const from = siteOf({
    branches,
    requests: collection("records", fields, { staffScope: "branchId" }),
  });
  const to = siteOf({
    branches,
    requests: collection("records", fields, { staffScope: "destination" }),
  });
  const site = await openSite(from);
  const business = { staff: null };
  const syd = await site.create("branches", { name: "Sydney" }, business);
  const per = await site.create("branches", { name: "Perth" }, business);
  await site.create("requests", { branchId: syd.id, destination: per.id }, business);
  await site.create("requests", { branchId: per.id, destination: syd.id }, business);
  expect(await site.during(scopeCounts(from, to))).toEqual([
    {
      change: {
        kind: "changed",
        before: {
          collection: "requests",
          key: "branch_id:reference:branches",
          directory: "branches",
        },
        after: {
          collection: "requests",
          key: "destination:reference:branches",
          directory: "branches",
        },
      },
      total: 2,
      moved: 2,
      missing: 0,
    },
  ]);
  await site.prepareRelease(to);
});

it("requires a backfill when the same field now points to another directory", async () => {
  const site = await openSite(scoped);
  const business = { staff: null };
  const syd = await site.create("branches", { name: "Sydney" }, business);
  await site.create("requests", { branchId: syd.id, subject: "Art" }, business);
  const next = siteOf({
    branches,
    offices: branches,
    requests: collection(
      "records",
      { branchId: { ...branchId, to: "offices" }, subject: text },
      { staffScope: "branchId" },
    ),
  });
  expect(await site.during(scopeCounts(scoped, next))).toMatchObject([
    {
      change: {
        kind: "changed",
        before: { directory: "branches" },
        after: { directory: "offices" },
      },
      total: 1,
      moved: 0,
      missing: 1,
    },
  ]);
  await expect(site.prepareRelease(next)).rejects.toThrow(/requests.branchId.*1 entry/u);
});
