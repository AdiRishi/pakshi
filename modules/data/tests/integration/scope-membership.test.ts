import { ask } from "@repo/module/runtime";
import { staffModule } from "@repo/staff/runtime";
import { watched } from "@repo/testing/watched-storage";
import { expect, it } from "vitest";

import { records } from "../../src/contract/index.ts";
import { scopeMembership } from "../../src/runtime.ts";
import { collection, openSite, siteOf, text } from "../site.ts";

const branches = collection("records", { name: text });
const branchId = { kind: "reference", to: "branches" } as const;
const requests = collection("records", { branchId, subject: text });
const ordinary = siteOf({ branches, requests });
const scoped = siteOf({ branches, requests: { ...requests, staffScope: "branchId" } });

it("invalidates a prepared review when the live writer swaps two destinations", async () => {
  const site = await openSite(ordinary);
  const syd = await site.create("branches", { name: "Sydney" });
  const per = await site.create("branches", { name: "Perth" });
  const art = await site.create("requests", { branchId: syd.id, subject: "Art" });
  const music = await site.create("requests", { branchId: per.id, subject: "Music" });
  await site.prepareRelease(scoped);
  const evidence = () => site.during(scopeMembership(ordinary, scoped));
  const before = await evidence();
  await site.update("requests", art.id, { branchId: syd.id, subject: "Drawing" });
  expect(await evidence()).toEqual(before);
  await site.update("requests", art.id, { branchId: per.id });
  await site.update("requests", music.id, { branchId: syd.id });
  expect(await evidence()).not.toEqual(before);
});

it("keeps the review through an exact retry and unrelated edits beside a renamed reference in more", async () => {
  const extra = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`old${i}`, text]));
  const site = await openSite(
    siteOf({ branches, requests: collection("records", extra) }),
    undefined,
    [staffModule],
  );
  await site.release(ordinary);
  const syd = await site.create("branches", { name: "Sydney" });
  const per = await site.create("branches", { name: "Perth" });
  const art = await site.create("requests", { branchId: syd.id, subject: "Art" });
  const renamed = siteOf({
    branches,
    requests: collection(
      "records",
      { office: { ...branchId, renamedFrom: "branchId" }, subject: text },
      { staffScope: "office" },
    ),
  });
  const first = await site.prepareRelease(renamed);
  const before = await site.during(scopeMembership(ordinary, renamed));
  await site.create("requests", { branchId: syd.id, subject: "Music" });
  await site.update("requests", art.id, { subject: "Drawing" });
  await site.update("branches", syd.id, { name: "Central" });
  expect(await site.prepareRelease(renamed)).not.toBe(first);
  expect(await site.during(scopeMembership(ordinary, renamed))).toEqual(before);
  await site.activate(first);
  expect(await site.during(scopeMembership(renamed, scoped))).toEqual([]);
  const rights = () => site.during(scopeMembership(renamed, scoped, ["requests"]));
  expect(await rights()).toEqual(before);
  await site.write(
    [
      {
        change: "update",
        collection: "requests",
        id: art.id,
        if: null,
        values: { office: per.id },
      },
    ],
    { staff: null },
  );
  expect(await rights()).not.toEqual(before);
});

it("tracks changes to either reference and keeps watching the live one during removal", async () => {
  const fields = { branchId, destination: branchId };
  const live = siteOf({
    branches,
    requests: collection("records", fields, { staffScope: "branchId" }),
  });
  const next = siteOf({
    branches,
    requests: collection("records", fields, { staffScope: "destination" }),
  });
  const site = await openSite(live, undefined, [staffModule]);
  const business = { staff: null };
  const syd = await site.create("branches", { name: "Sydney" }, business);
  const per = await site.create("branches", { name: "Perth" }, business);
  const { id } = await site.create("requests", { branchId: syd.id, destination: syd.id }, business);
  await site.prepareRelease(next);
  const removed = siteOf({ branches, requests: collection("records", fields) });
  await site.prepareRelease(removed);
  const evidence = () => site.during(scopeMembership(live, next, ["requests"]));
  const removal = () => site.during(scopeMembership(live, removed));
  const move = (field: string) =>
    site.write(
      [{ change: "update", collection: "requests", id, if: null, values: { [field]: per.id } }],
      business,
    );
  const [old, candidate] = await evidence();
  expect(old?.binding.key).toBe("branch_id:reference:branches");
  expect(candidate?.binding.key).toBe("destination:reference:branches");
  await move("destination");
  const [same, moved] = await evidence();
  expect(same).toEqual(old);
  expect(moved?.records).not.toEqual(candidate?.records);
  expect(await removal()).toEqual([old]);
  await move("branchId");
  const [transferred, unchanged] = await evidence();
  expect(transferred?.records).not.toEqual(old?.records);
  expect(unchanged).toEqual(moved);
  expect(await removal()).toEqual([transferred]);
});

it("watches each directory separately when the same field changes destination", async () => {
  const next = siteOf({
    offices: branches,
    requests: collection(
      "records",
      { branchId: { ...branchId, to: "offices" }, subject: text },
      { staffScope: "branchId" },
    ),
  });
  const site = await openSite(scoped);
  const release = await site.prepareRelease(next);
  const evidence = () => site.during(scopeMembership(scoped, next));
  const [old, candidate] = await evidence();
  expect(old?.binding.directory).toBe("branches");
  expect(candidate?.binding.directory).toBe("offices");
  await site.create("offices", { name: "Central" }, { release, staff: null });
  const [same, opened] = await evidence();
  expect(same).toEqual(old);
  expect(opened?.directory).not.toEqual(candidate?.directory);
  await site.create("branches", { name: "Central" }, { staff: null });
  const [added, unchanged] = await evidence();
  expect(added?.directory).not.toEqual(old?.directory);
  expect(unchanged).toEqual(opened);
});

it("refuses a missing assigned branch and detects its recreation with the same ID", async () => {
  const site = await openSite(ordinary);
  const add = () =>
    site.staff("records.create", { collection: "branches", id: "syd", values: { name: "Sydney" } });
  await add();
  await site.prepareRelease(scoped);
  const review = (target: string | null) =>
    site.during(scopeMembership(ordinary, scoped, [], [{ directory: "branches", target }]));
  const [before] = await review("syd");
  await site.delete("branches", "syd", true);
  await expect(review("syd")).rejects.toMatchObject({ code: "invalid" });
  const [gone] = await review(null);
  expect(gone?.directory).not.toEqual(before?.directory);
  await add();
  const [after] = await review("syd");
  expect(after?.directory).not.toEqual(gone?.directory);
  expect(after?.directory).not.toEqual(before?.directory);
  expect(after?.records).toEqual(before?.records);
});

it("invalidates reviews when a branch becomes unavailable and again when it returns", async () => {
  const site = await openSite(ordinary);
  const { id } = await site.create("branches", { name: "Sydney" });
  await site.prepareRelease(scoped);
  const review = () =>
    site.during(scopeMembership(ordinary, scoped, [], [{ directory: "branches", target: id }]));
  const before = await review();
  await site.rows("UPDATE records_branches SET held_until = 1, held_by = 'me', payment_id = 'one'");
  await expect(review()).rejects.toMatchObject({ code: "invalid" });
  await site.rows("UPDATE records_branches SET held_until = NULL, held_by = NULL");
  expect(await review()).not.toEqual(before);
  await site.delete("branches", id);
  await expect(review()).rejects.toMatchObject({ code: "invalid" });
});

it("retires a binding only after the last prepared release using it expires", async () => {
  const site = await openSite(ordinary);
  const withoutReference = siteOf({ branches, requests: collection("records", { subject: text }) });
  await site.release(withoutReference);
  const evidence = () => site.during(scopeMembership(withoutReference, scoped));
  await expect(evidence()).rejects.toMatchObject({ code: "invalid" });
  await site.prepareRelease(scoped);
  const [first] = await evidence();
  const day = 86_400_000;
  site.clock.now += 2 * day;
  await site.runJob("data.tidy", {});
  expect(await evidence()).toEqual([first]);
  site.clock.now += 30 * day;
  await site.runJob("data.tidy", {});
  await expect(evidence()).rejects.toMatchObject({ code: "invalid" });
  await site.prepareRelease(scoped);
  const [again] = await evidence();
  expect(again?.records).not.toEqual(first?.records);
  expect(again?.directory).not.toEqual(first?.directory);
});

it("reads prepared evidence without scanning records or writing to the database", async () => {
  let reads = 0;
  let writes = false;
  const site = await openSite(ordinary, (storage) =>
    watched(storage, {
      after({ rowsRead, wrote }) {
        reads += rowsRead;
        writes ||= wrote;
      },
    }),
  );
  await site.rows(`INSERT INTO records_branches (id, version, created_at, updated_at, "name:text")
    VALUES ('syd', 'v', 1, 1, 'Sydney')`);
  await site.prepareRelease(scoped);
  const before = await site.during(scopeMembership(ordinary, scoped));
  await site.rows(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 512)
    INSERT INTO records_requests (id, version, created_at, updated_at, "branch_id:reference:branches", "subject:text")
    SELECT printf('%04d', i), 'v', i, i, 'syd', 'Art' FROM n`);
  reads = 0;
  writes = false;
  const after = await site.during(scopeMembership(ordinary, scoped));
  expect(after).toEqual(before);
  expect(reads).toBeLessThan(32);
  expect(writes).toBe(false);
  await site.rows("UPDATE records_requests SET deleted_at = 1");
  expect(await site.during(scopeMembership(ordinary, scoped))).not.toEqual(after);
});

it("keeps approval for a new booking but requires review when it also becomes a directory entry", async () => {
  const site = await openSite(ordinary);
  const branch = await site.create("branches", { name: "Sydney" });
  const tickets = siteOf({
    branches,
    requests,
    tickets: collection(
      "records",
      { request: { kind: "reference", to: "requests" } },
      { staffScope: "request" },
    ),
  });
  await site.prepareRelease(scoped);
  await site.prepareRelease(tickets);
  const bookings = () => site.during(scopeMembership(ordinary, scoped));
  const directory = () => site.during(scopeMembership(ordinary, tickets));
  const previous = await bookings();
  const targets = await directory();
  await site.create("requests", { branchId: branch.id, subject: "Dance" });
  expect(await bookings()).toEqual(previous);
  const afterFreeBooking = await directory();
  expect(afterFreeBooking).not.toEqual(targets);

  const booking = { collection: "requests", id: "one" };
  const values = { branchId: branch.id, subject: "Music" };
  await site.hold(
    [{ ...booking, values, accountId: null, paymentId: "payment" }],
    site.clock.now + 60_000,
    "guest",
  );
  expect(await directory()).toEqual(afterFreeBooking);
  await site.during(ask(records, "keep", { records: [booking], hold: null }));
  expect(await bookings()).toEqual(previous);
  expect(await directory()).not.toEqual(afterFreeBooking);
});

it("keeps approval through hold replacement and release until a confirmed booking is removed", async () => {
  const site = await openSite(ordinary);
  const branch = await site.create("branches", { name: "Sydney" });
  await site.prepareRelease(scoped);
  const evidence = () => site.during(scopeMembership(ordinary, scoped));
  const before = await evidence();
  const booking = { collection: "requests", id: "one" };
  const reserve = (subject: string) =>
    site.hold(
      [
        {
          ...booking,
          values: { branchId: branch.id, subject },
          accountId: null,
          paymentId: "payment",
        },
      ],
      site.clock.now + 60_000,
      "guest",
    );
  await reserve("Art");
  await reserve("Music");
  expect(await evidence()).toEqual(before);
  await site.during(ask(records, "release", { records: [booking] }));
  expect(await evidence()).toEqual(before);
  await site.during(ask(records, "keep", { records: [booking], hold: null }));
  expect(await site.get("requests", "one")).toMatchObject({ subject: "Music" });
  expect(await evidence()).toEqual(before);
  await site.during(ask(records, "remove", { records: [booking] }));
  expect(await evidence()).not.toEqual(before);
});

it("invalidates approval if a live checkout holds a booking and its destination together", async () => {
  const site = await openSite(ordinary);
  const release = await site.prepareRelease(scoped);
  const evidence = () => site.during(scopeMembership(ordinary, scoped));
  const before = await evidence();
  const payment = { accountId: null, paymentId: "checkout" };
  await site.hold(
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
  );
  expect(await evidence()).not.toEqual(before);
  await expect(site.activate(release)).rejects.toMatchObject({
    code: "invalid",
    fields: ["branchId"],
  });
});
