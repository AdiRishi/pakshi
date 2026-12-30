import type { Selection } from "@repo/module/contract";
import { ask as askModule } from "@repo/module/runtime";
import { watched } from "@repo/testing/watched-storage";
import { assert, expect, it } from "vitest";

import { records } from "../../src/contract/index.ts";
import { asked, business, listing, openDesk, perth } from "../desk.ts";
import { creating } from "../site.ts";

const collection = "requests";
const editSydney = { target: "syd", role: "editor" };
const editPerth = { target: "per", role: "editor" };
const art = { collection, id: "art" };
const missing = { refused: { code: "not_found" } };
const stale = { refused: { code: "condition" } };

async function editor(duringCheck?: () => Promise<void>) {
  const session = await openDesk(undefined, duringCheck);
  const { ask, assign, desk, signInAs } = session;
  await assign("ana", [editSydney, perth]);
  const ana = await signInAs("ana");
  const seen = async (id: string) => {
    const {
      record: { version },
    } = await desk.staff("records.open", { collection, id }, ana);
    return { collection, id, version };
  };
  const create = (branchId: string) =>
    ask("records.create", {
      collection,
      id: "new",
      values: { branchId, subject: "Class", seats: 2 },
    });
  const bulk = (id: string, selection: Selection | null) =>
    ask("records.change", { collection, values: { seats: 8 } }, undefined, { id, selection });
  return { ...session, ana, seen, create, bulk };
}

it("creates only at a live branch where this member has edit", async () => {
  const { create, desk } = await editor();
  for (const branch of ["per", "mel", "missing"])
    expect(await create(branch)).toMatchObject(missing);
  expect(await desk.get(collection, "new", {}, business)).toBeNull();
  expect(await create("syd")).toMatchObject({
    ok: { id: "new", values: { branchId: "syd", approved: false } },
  });
});

it("checks the saved branch and version and preserves the site's fields", async () => {
  const { ask, seen, desk } = await editor();
  const target = await seen("art");
  const change = (id: string) =>
    ask("records.change", { ...target, id, values: { subject: "New" } });
  expect(await change("dance")).toEqual(await change("gone"));
  expect(await change("drama")).toMatchObject(missing);
  expect(await ask("records.change", { ...target, values: { approved: true } })).toMatchObject({
    refused: { code: "invalid" },
  });
  expect(await change("art")).toMatchObject({
    ok: { values: { subject: "New", approved: false } },
  });
  expect(await change("art")).toMatchObject(stale);
  expect(await desk.get(collection, "art", { withPrivate: true }, business)).toMatchObject({
    note: "Private Sydney art",
    approved: false,
    fee: { $money: [300, "GBP"] },
  });
});

it("cannot transfer with an ordinary edit even when both branches grant edit", async () => {
  const { ask, seen, assign, desk } = await editor();
  const target = await seen("art");
  const move = () => ask("records.change", { ...target, values: { branchId: "per" } });
  expect(await move()).toHaveProperty("refused");
  await assign("ana", [editSydney, editPerth]);
  expect(await move()).toHaveProperty("refused");
  expect(await desk.get(collection, "art", {}, business)).toMatchObject({
    branchId: "syd",
    version: target.version,
  });
  expect(
    await ask("records.change", { ...target, values: { branchId: "syd", seats: 5 } }),
  ).toMatchObject({ ok: { values: { seats: 5 } } });
});

it("binds deletion, restore and erasure to the displayed version and current assignment", async () => {
  const { ask, seen, assign, desk, signInAs } = await editor();
  const target = await seen("art");
  const remove = (forever: boolean) => ask("records.delete", { ...target, forever });
  expect(await ask("records.delete", { ...art, forever: false })).toHaveProperty("refused");
  expect(await remove(false)).toEqual({ ok: null });
  await assign("ana", [editPerth]);
  expect(await ask("records.bring_back", target)).toMatchObject(missing);
  expect(await remove(true)).toMatchObject(missing);
  expect(await desk.get(collection, "art", {}, business)).toBeNull();
  await assign("ana", [editSydney]);
  expect(await ask("records.bring_back", art)).toHaveProperty("refused");
  expect(await ask("records.bring_back", { ...target, version: "old" })).toMatchObject(stale);
  expect(await ask("records.bring_back", target)).toMatchObject({
    ok: { id: "art", deletedAt: null },
  });
  expect(await remove(true)).toMatchObject(stale);
  const {
    record: { version: restored },
  } = await desk.staff("records.open", art, await signInAs("ana"));
  expect(await ask("records.delete", { ...art, version: restored, forever: true })).toEqual({
    ok: null,
  });
  expect(await ask("records.open", art)).toMatchObject(missing);
});

it("rechecks the editor role after a site check before attaching a file", async () => {
  const { ask, seen, desk, admin } = await editor(async () => {
    await admin("staff.save_role", { id: "editor", label: "Editor", can: ["requests.read"] });
  });
  const target = await seen("art");
  const id = await desk.saveImage("art.png");
  const values = { subject: "Changed", photo: { $image: { id, alt: "Art" } } };
  expect(await ask("records.change", { ...target, values })).toMatchObject(missing);
  expect(await desk.usersOf(id)).toEqual([]);
  expect(await desk.get(collection, "art", {}, business)).toMatchObject({
    subject: "Sydney art",
    version: target.version,
  });
});

it("rechecks the create destination after the site check", async () => {
  const { create, assign, desk } = await editor(async () => {
    await assign("ana", [editPerth]);
  });
  expect(await create("syd")).toMatchObject(missing);
  expect(await desk.get(collection, "new", {}, business)).toBeNull();
});

it("refuses an unsupported privileged batch before its records or event are saved", async () => {
  const { desk, ana } = await editor();
  const changes = [
    creating("notices", { subject: "Another" }, "another"),
    { change: "update", collection, id: "art", if: null, values: { approved: true } } as const,
  ];
  const input = { changes, events: [{ event: "request.saved", values: {}, once: null }] };
  await expect(desk.call("data.write", input, ana)).rejects.toMatchObject({ code: "not_allowed" });
  expect(await desk.get("notices", "another", {}, business)).toBeNull();
  await desk.settle();
  expect(desk.events).toEqual([]);
  await desk.call("data.write", input, business);
  expect(await desk.get(collection, "art", {}, business)).toMatchObject({ approved: true });
  await desk.settle();
  expect(desk.events).toMatchObject([{ name: "request.saved" }]);
});

it("refuses a staff upsert that could replace a different record by key", async () => {
  const { desk, ana } = await editor();
  await expect(
    desk.write(
      [
        {
          change: "upsert",
          collection,
          id: "new",
          key: { subject: "Melbourne drama" },
          values: { branchId: "syd", seats: 1 },
        },
      ],
      ana,
    ),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await desk.get(collection, "drama", {}, business)).toMatchObject({ branchId: "mel" });
});

it("does not edit an orphan after a paid branch is removed, even under All", async () => {
  const { ask, desk, assign, signInAs } = await editor();
  await assign("ana", [{ target: null, role: "editor" }]);
  const paid = { collection: "branches", id: "paid" };
  await desk.hold(
    [{ ...paid, values: { name: "Paid" }, paymentId: "payment", accountId: null }],
    desk.clock.now + 1000,
    "guest",
  );
  await desk.during(askModule(records, "keep", { records: [paid], hold: null }), business);
  await desk.write(
    [creating(collection, { branchId: "paid", subject: "Paid request", seats: 1 }, "paid-request")],
    business,
  );
  const target = { collection, id: "paid-request" };
  const {
    record: { version },
  } = await desk.staff("records.open", target, await signInAs("ana"));
  await desk.during(askModule(records, "remove", { records: [paid] }), business);
  expect(await ask("records.change", { ...target, version, values: { seats: 2 } })).toMatchObject(
    missing,
  );
  await expect(
    desk.write([{ ...target, change: "update", values: { seats: 2 }, if: null }], business),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await desk.get(collection, target.id, {}, business)).toMatchObject({ seats: 1 });
});

it("omits hidden failure labels and rejects read-only records in explicit work", async () => {
  const { bulk, desk } = await editor();
  const id = crypto.randomUUID();
  expect(await bulk(id, { list: asked, ids: ["dance", "art", "drama"] })).toMatchObject({
    ok: { left: 3 },
  });
  const done = await bulk(id, null);
  expect(done).toMatchObject({
    ok: { done: 1, left: 0, refused: [{ name: null }, { name: null }] },
  });
  expect(JSON.stringify(done)).not.toContain("Melbourne drama");
  expect(await desk.get(collection, "dance", {}, business)).toMatchObject({ seats: 2 });
  expect(await desk.get(collection, "art", {}, business)).toMatchObject({ seats: 8 });
});

it("rechecks remembered list work after a revocation between batches", async () => {
  const { bulk, desk, assign, ana } = await editor();
  await desk.write(
    Array.from({ length: 20 }, (_, n) =>
      creating(collection, { branchId: "syd", subject: "Extra " + n, seats: 1 }, "extra" + n),
    ),
    business,
  );
  const page = await desk.staff("records.list", listing, ana);
  assert.isNotNull(page.seen);
  const id = crypto.randomUUID();
  expect(await bulk(id, { list: asked, seen: page.seen, total: 23, except: [] })).toMatchObject({
    ok: { left: 23 },
  });
  expect(await bulk(id, null)).toMatchObject({ ok: { done: 20, left: 3 } });
  await assign("ana", [editPerth]);
  const done = await bulk(id, null);
  expect(done).toMatchObject({
    ok: { done: 20, left: 0, refused: [{ name: null }, { name: null }, { name: null }] },
  });
  expect(JSON.stringify(done)).not.toContain("Sydney");
  expect(await desk.get(collection, "art", {}, business)).toMatchObject({ seats: 1 });
});

it("cannot reuse work on another collection with the same ID", async () => {
  const { bulk, desk, ask, admin } = await editor();
  await admin("staff.save_role", {
    id: "editor",
    label: "Editor",
    can: ["requests.edit", "appointments.edit"],
  });
  await desk.write([creating("appointments", { branchId: "syd" }, "art")], business);
  const id = crypto.randomUUID();
  await bulk(id, { list: asked, ids: ["art"] });
  expect(await bulk(id, null)).toMatchObject({ ok: { done: 1 } });
  const input = { collection: "appointments", forever: true };
  const next = crypto.randomUUID();
  const list = { ...asked, collection: "appointments" };
  const begin = await ask("records.delete", input, undefined, {
    id: next,
    selection: { list, doneBy: id },
  });
  expect(begin).toMatchObject({ ok: { left: 0 } });
  expect(await desk.get("appointments", "art", {}, business)).toMatchObject({ branchId: "syd" });
});

it("rejects a stale version when a record changes during the site check", async () => {
  const { desk, ask, seen } = await editor(async () => {
    await desk.write(
      [{ ...art, change: "update", values: { subject: "Updated" }, if: null }],
      business,
    );
  });
  const target = await seen("art");
  expect(await ask("records.change", { ...target, values: { seats: 9 } })).toMatchObject(stale);
  expect(await desk.get(collection, "art", {}, business)).toMatchObject({
    subject: "Updated",
    seats: 1,
  });
});

it.each([false, true])(
  "blocks a deletion that would also remove another branch's request, forever=%s",
  async (forever) => {
    const { ask, desk, admin } = await editor();
    await admin("staff.save_role", { id: "desk", label: "Desk", can: ["notices.edit"] });
    await desk.write(
      [{ change: "update", collection, id: "drama", values: { noticeId: "reminder" }, if: null }],
      business,
    );
    const remove = { collection: "notices", id: "reminder", forever };
    expect(await ask("records.delete", remove)).toHaveProperty("refused");
    expect(await desk.get(collection, "drama", {}, business)).toMatchObject({
      noticeId: "reminder",
    });
    expect(await desk.get("notices", "reminder", {}, business)).toMatchObject({
      subject: "Reminder",
    });
    await desk.write([{ ...remove, change: "delete", if: null }], business);
    expect(await desk.get(collection, "drama", {}, business)).toBeNull();
  },
);

it("does not return a replacement record saved before staff read back their change", async () => {
  let watching = false;
  const { ask, desk, assign, signInAs } = await openDesk((storage) =>
    watched(storage, {
      after({ wrote }) {
        if (!watching || !wrote) return;
        const moved = storage.sql
          .exec(`UPDATE records_requests SET version = 'replacement',
          "branch_id:reference:branches" = 'per', "subject:text" = 'Perth replacement'
          WHERE id = 'art' AND "subject:text" = 'Saved' RETURNING id`)
          .toArray();
        if (moved.length) watching = false;
      },
    }),
  );
  await assign("ana", [editSydney, perth]);
  const {
    record: { version },
  } = await desk.staff("records.open", art, await signInAs("ana"));
  watching = true;
  const result = await ask("records.change", { ...art, version, values: { subject: "Saved" } });
  expect(watching).toBe(false);
  expect(result).toMatchObject(missing);
  expect(JSON.stringify(result)).not.toContain("Perth replacement");
});
