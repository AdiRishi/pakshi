import type { SiteDefinition } from "@repo/definition";
import { createStaffClient, StaffCallFailed } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import {
  listing,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  type Studio,
  withApp,
} from "../support/studio.ts";

const roomReference = { kind: "reference", to: "rooms" } as const;
const site: SiteDefinition = siteOf({
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    fields: { mobile: { kind: "text", format: "phone", optional: true } },
  },
  roles: {
    desk: { label: "Desk", can: ["rooms.edit", "bookings.read", "activity.read"] },
    door: { label: "Door", can: ["bookings.read", "activity.read"] },
  },
  collections: {
    rooms: { made: "records", fields: { name: { kind: "text" } } },
    reviews: {
      made: "records",
      moderated: { except: ["likes"] },
      fields: { words: { kind: "text" }, likes: { kind: "number", optional: true } },
    },
    bookings: {
      made: "records",
      todo: { state: "New" },
      fields: {
        state: { kind: "select", options: ["New", "Done"] },
        roomId: roomReference,
      },
    },
  },
});

const allRooms = {
  collection: "rooms",
  show: "all",
  search: null,
  where: {},
  orderBy: [],
} as const;

const addRooms = async (studio: Studio, count: number) => {
  for (const id of Array.from({ length: count }, (_, index) => `room${index}`))
    await studio.call("records.create", { collection: "rooms", id, values: { name: id } });
};

/** Everything that a list of records finds now, but for a few. */
async function everythingIn(
  studio: Studio,
  list: Omit<Parameters<typeof studio.call<"records.list">>[1], "cursor">,
  except: readonly string[] = [],
) {
  const { total, seen } = await studio.call("records.list", {
    ...list,
    limit: 1,
    cursor: null,
    total: true,
  });
  return { list, total: total ?? 0, seen: seen ?? "", except };
}

it("continues a room search without repeating results and rejects a cursor for another search", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  await addRooms(olga, 3);
  const list = { ...allRooms, search: "room" };
  const first = await olga.call("records.list", { ...list, cursor: null, limit: 1, total: true });
  expect(first.total).toBe(3);
  expect(first.items).toHaveLength(1);
  const next = await olga.call("records.list", { ...list, cursor: first.nextCursor, limit: 3 });
  expect(next.total).toBeNull();
  expect([...first.items, ...next.items].map(({ id }) => id).sort()).toEqual([
    "room0",
    "room1",
    "room2",
  ]);
  await expect(
    olga.call("records.list", { ...list, search: "Attic", cursor: first.nextCursor }),
  ).rejects.toMatchObject({ code: "invalid" });
});

const removeRooms = { collection: "rooms", forever: false };
const booking = { collection: "bookings", id: "asha" };
const bookRoom = (studio: Studio, roomId: string) =>
  studio.call("records.create", { ...booking, values: { state: "New", roomId } });

it("logs bulk deletion and spares booked, excluded and unmatched rooms", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  const names = Array.from({ length: 45 }, (_, index) => `Room ${index + 10}`);
  for (const name of [...names, "Attic"])
    await olga.call("records.create", { collection: "rooms", id: name, values: { name } });
  const booked = await bookRoom(olga, "Room 12");
  expect(booked.isWaiting).toBe(true);

  const id = crypto.randomUUID();
  const chosen = await everythingIn(olga, { ...allRooms, search: "Room" }, ["Room 20", "Room 21"]);
  const desk = await openAsColleague(olga, "Dora", "desk");
  await expect(
    desk.callMany("records.delete", removeRooms, { ...chosen, total: 44 }, { id }),
  ).rejects.toMatchObject({ code: "condition", message: expect.stringContaining("one more") });
  const progress: number[] = [];
  const done = await desk.callMany("records.delete", removeRooms, chosen, {
    id,
    onProgress: (count) => progress.push(count),
  });
  expect(done).toMatchObject({ done: 42, refused: [{ id: "Room 12", name: "Room 12" }] });
  expect(progress.at(-1)).toBe(42);
  const left = await olga.call("records.list", { ...allRooms, cursor: null, limit: 50 });
  expect(left.items.map(({ title }) => title).sort()).toEqual([
    "Attic",
    "Room 12",
    "Room 20",
    "Room 21",
  ]);

  // One line for all of it, and each room still has its own.
  const log = await olga.call("activity.list", { search: null, cursor: null, limit: 1 });
  expect(log.items).toMatchObject([
    { operation: "records.delete", by: { name: "Dora" }, together: { count: 42 } },
  ]);
  const room = { kind: "entry", collection: "rooms", id: "Room 30" };
  const own = await olga.call("activity.list", { thing: room, search: null, cursor: null });
  expect(own.items.map(({ operation }) => operation)).toEqual(["records.delete", "records.create"]);
});

it("enforces collection permissions and rejects a bulk selection from another collection", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  await addRooms(olga, 1);
  await bookRoom(olga, "room0");
  await olga.call("records.create", { collection: "rooms", id: "asha", values: { name: "Attic" } });
  const desk = await openAsColleague(olga, "Dora", "desk");
  const bookings = { list: { ...allRooms, collection: "bookings" }, ids: ["asha"] } as const;
  await expect(
    desk.callMany("records.delete", { collection: "bookings", forever: false }, bookings, {
      id: crypto.randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await expect(
    desk.callMany("records.delete", removeRooms, bookings, { id: crypto.randomUUID() }),
  ).rejects.toMatchObject({ code: "invalid" });
  for (const collection of ["rooms", "bookings"]) {
    const { record } = await olga.call("records.open", { collection, id: "asha" });
    expect(record.deletedAt).toBeNull();
  }
});

it("redacts a bulk refusal on replay after staff erase the booked room", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  const room = { collection: "rooms", id: "a" };
  await olga.call("records.create", { ...room, values: { name: "Attic" } });
  await bookRoom(olga, room.id);
  await addRooms(olga, 1);
  const desk = await openAsColleague(olga, "Dora", "desk");
  const chosen = await everythingIn(desk, allRooms);
  const id = crypto.randomUUID();
  const remove = () => desk.callMany("records.delete", removeRooms, chosen, { id });
  const before = await remove();
  expect(before).toMatchObject({ done: 1, refused: [{ id: room.id, name: "Attic" }] });

  await olga.call("records.delete", { ...booking, forever: true });
  await olga.call("records.delete", { ...room, forever: true });
  const again = await remove();
  expect(again).toMatchObject({ done: 1, refused: [{ id: room.id, name: null }] });
  expect(again.refused[0]?.message).not.toContain("Attic");
  expect(again.refused[0]?.message).not.toBe(before.refused[0]?.message);
});

it("goes on after a broken connection, and leaves alone what a colleague changed", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  await olga.call("records.create", { collection: "rooms", id: "r", values: { name: "Room" } });
  const add = (id: string) =>
    olga.call("records.create", {
      collection: "bookings",
      id,
      values: { state: "New", roomId: "r" },
    });
  const ids = Array.from({ length: 45 }, (_, index) => `b${index + 10}`);
  for (const one of ids) await add(one);

  // Changing one puts it behind the others in this order.
  const list = {
    collection: "bookings",
    show: "all",
    search: null,
    where: { state: "New" },
    orderBy: [["updatedAt", "asc"]],
  } as const;
  const everything = await everythingIn(olga, list);
  let offline = false;
  const shaky = createStaffClient({
    send: (path, init) => {
      if (offline) throw new TypeError("The connection is gone.");
      return olga.send(path, init);
    },
  });
  const finish = (
    studio: Pick<Studio, "callMany">,
    id: string,
    onProgress?: (done: number) => void,
  ) =>
    studio.callMany(
      "records.change",
      { collection: "bookings", values: { state: "Done" } },
      everything,
      { id, ...(onProgress && { onProgress }) },
    );
  const id = crypto.randomUUID();
  await expect(
    finish(shaky, id, (done) => {
      offline = done > 0;
    }),
  ).rejects.toBeInstanceOf(StaffCallFailed);
  offline = false;

  // Meanwhile somebody books, and a colleague changes the last one.
  await add("late");
  const last = { collection: "bookings", id: "b54" };
  const { record } = await olga.call("records.open", last);
  await olga.call("records.change", {
    ...last,
    version: record.version,
    values: { roomId: "r", state: "New" },
  });
  expect(await finish(shaky, id)).toMatchObject({
    done: 44,
    refused: [{ id: "b54", name: "Room", message: expect.stringContaining("changed this") }],
  });
  const waiting = await olga.call("records.list", {
    ...listing,
    ...list,
    show: "all",
    orderBy: [],
  });
  expect(waiting.items.map((one) => one.id)).toEqual(["late", "b54"]);

  // Nothing was done twice: each has one line, and the same again only says how it went.
  const lines = await olga.call("activity.list", {
    together: id,
    search: null,
    cursor: null,
    total: true,
  });
  expect(lines.total).toBe(44);
  expect(await finish(olga, id)).toMatchObject({ done: 44 });
  await expect(finish(olga, crypto.randomUUID())).rejects.toThrow("44 fewer");
});

it("leaves alone what came in or changed after somebody read the list, and takes it all back", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  await addRooms(olga, 5);
  const rename = async (id: string, name: string) => {
    const { record } = await olga.call("records.open", { collection: "rooms", id });
    const { version } = record;
    await olga.call("records.change", { collection: "rooms", id, version, values: { name } });
  };
  const remove = { collection: "rooms", forever: false };
  const press = async (selection: Awaited<ReturnType<typeof everythingIn>>, id: string) =>
    olga.callMany("records.delete", remove, selection, { id });

  // One goes and another one comes, so there are as many as before.
  const before = await everythingIn(olga, allRooms);
  const gone = await olga.call("records.open", { collection: "rooms", id: "room0" });
  const { version } = gone.record;
  await olga.call("records.delete", { ...remove, id: "room0", version });
  await olga.call("records.create", { collection: "rooms", id: "new", values: { name: "New" } });
  await expect(press(before, crypto.randomUUID())).rejects.toThrow("one less in this list");

  const seen = await everythingIn(olga, allRooms);
  await olga.call("records.create", {
    collection: "rooms",
    id: "later",
    values: { name: "Later" },
  });
  await rename("room1", "Another name");
  const id = crypto.randomUUID();
  expect(await press(seen, id)).toMatchObject({
    done: 4,
    added: 1,
    refused: [{ id: "room1", message: expect.stringContaining("changed this"), isHalfway: false }],
  });
  const names = async () => {
    const { items } = await olga.call("records.list", { ...allRooms, cursor: null });
    return items.map(({ id: one }) => one).sort();
  };
  expect(await names()).toEqual(["later", "room1"]);

  const undone = await olga.callMany(
    "records.bring_back",
    { collection: "rooms" },
    { list: { ...allRooms, show: "deleted" }, doneBy: id },
    { id: crypto.randomUUID() },
  );
  expect(undone).toMatchObject({ done: 4, refused: [] });
  // The one that was deleted before stays deleted.
  expect(await names()).toEqual(["later", "new", "room1", "room2", "room3", "room4"]);
});

const refunds: SiteDefinition = {
  ...site,
  payments: { currencies: { GBP: "stripe" } },
  roles: { ...site.roles, till: { label: "Till", can: ["rooms.read", "payments.refund"] } },
  handlers: {
    events: [],
    jobs: [],
    actions: [
      {
        collection: "rooms",
        name: "give-back",
        label: "Give it back",
        input: {},
        needs: "payments.refund",
      },
    ],
    reports: [],
    workflows: [],
  },
};
const giveBack = { collection: "rooms", action: "give-back", language: "en", input: {} };

function closeAfterProgress(done: number) {
  if (done > 0) throw new Error("Somebody closes the window.");
}

const refundRequests = async () => (await env.SITE.fetch("https://site/refunds")).json<string[]>();

it("asks for one code and sends each selected room to the site once across two windows", async () => {
  await openSite(refunds);
  const olga = await openAsOwner();
  await addRooms(olga, 65);
  const studio = await withApp(olga);
  const id = crypto.randomUUID();
  const everything = await everythingIn(olga, allRooms);
  const begin = studio.callMany("records.run_action", giveBack, everything, {
    id,
    onProgress: closeAfterProgress,
  });
  await expect(begin).rejects.toThrow("closes the window");
  // Both windows continue the same selection concurrently.
  const goOn = () => studio.goOnWithMany("records.run_action", { id });
  expect(await Promise.all([goOn(), goOn()])).toEqual([
    { done: 65, added: 0, refused: [] },
    { done: 65, added: 0, refused: [] },
  ]);
  expect(studio.asked).toEqual([0]);
  expect((await refundRequests()).sort()).toEqual(
    Array.from({ length: 65 }, (_, index) => `room${index}`).sort(),
  );
  const lines = await olga.call("activity.list", {
    together: id,
    search: null,
    cursor: null,
    total: true,
  });
  expect(lines.total).toBe(65);
});

it("pauses a bulk action after a role change and resumes only the remaining rooms", async () => {
  await openSite(refunds);
  const olga = await openAsOwner();
  await addRooms(olga, 25);
  const tim = await openAsColleague(olga, "Tim", "till");
  const till = await withApp(tim);
  const id = crypto.randomUUID();
  const everything = await everythingIn(olga, allRooms);
  const press = (onProgress: (done: number) => void = () => {}) =>
    till.callMany("records.run_action", giveBack, everything, { id, onProgress });
  await expect(press(closeAfterProgress)).rejects.toThrow("closes the window");
  const done = await refundRequests();
  expect(done.length).toBeGreaterThan(0);
  expect(done.length).toBeLessThan(25);
  const { id: his } = await tim.call("staff.me", {});
  const owner = await withApp(olga);
  await owner.call("staff.change_role", { id: his, role: "desk" });

  await expect(press()).rejects.toMatchObject({
    code: "not_allowed",
    message: expect.not.stringContaining("room"),
  });
  expect(await refundRequests()).toEqual(done);
  await owner.call("staff.change_role", { id: his, role: "till" });
  expect(await press()).toEqual({ done: 25, added: 0, refused: [] });
  expect((await refundRequests()).sort()).toEqual(
    Array.from({ length: 25 }, (_, index) => `room${index}`).sort(),
  );
});

const bookingList = { operation: "records.list", collection: "bookings" };
const allBookings = { collection: "bookings", show: "all", search: null, where: {}, orderBy: [] };
const newBookings = {
  id: "new-bookings",
  list: bookingList,
  name: "New",
  asked: { ...allBookings, where: { state: "New" } },
  view: { search: "", filters: { state: { choices: ["New"] } } },
  isCounted: true,
};
const inTheAttic = {
  ...newBookings,
  id: "attic",
  name: "Attic",
  asked: { ...allBookings, where: { roomId: "a" } },
  view: { search: "", filters: { roomId: { choices: ["a"] } } },
};
const views = (studio: Studio) => studio.call("staff.views", { list: bookingList });

async function shareBookingViews() {
  await openSite(site);
  const olga = await openAsOwner();
  await olga.call("records.create", { collection: "rooms", id: "a", values: { name: "Attic" } });
  await olga.call("staff.save_view", newBookings);
  await olga.call("staff.save_view", inTheAttic);
  return olga;
}

it("hides a shared booking view and its activity from staff who cannot see its room", async () => {
  const olga = await shareBookingViews();
  const wren = await openAsColleague(olga, "Wren", "door");
  const dora = await openAsColleague(olga, "Dora", "desk");
  const visible = [
    { name: "Attic", asked: inTheAttic.asked },
    { name: "New", asked: newBookings.asked },
  ];
  expect(await views(olga)).toMatchObject(visible);
  expect(await views(wren)).toMatchObject([{ name: "New", asked: newBookings.asked }]);
  const rooms = { operation: "records.list", collection: "rooms" };
  await expect(wren.call("staff.views", { list: rooms })).rejects.toMatchObject({
    code: "not_allowed",
  });
  const hidden = { id: inTheAttic.id, list: bookingList };
  await expect(wren.call("staff.delete_view", hidden)).rejects.toMatchObject({ code: "not_found" });
  await expect(
    wren.call("staff.save_view", { ...newBookings, ...hidden, name: "Mine" }),
  ).rejects.toMatchObject({ code: "not_found" });
  expect(await views(dora)).toMatchObject(visible);
  const search = { search: "attic", cursor: null };
  expect((await dora.call("activity.list", search)).items).toContainEqual(
    expect.objectContaining({
      operation: "staff.save_view",
      thing: expect.objectContaining({ name: "Attic" }),
    }),
  );
  expect((await wren.call("activity.list", search)).items).toEqual([]);
});

it("requires staff to repair a shared view after a release hides its filter", async () => {
  const olga = await shareBookingViews();
  const dora = await openAsColleague(olga, "Dora", "desk");
  await openSite({
    ...site,
    collections: {
      ...site.collections,
      bookings: {
        made: "records",
        fields: {
          state: { kind: "select", options: ["New", "Done"], staff: "hidden", default: "New" },
          roomId: roomReference,
        },
      },
    },
  });
  expect(await views(dora)).toMatchObject([
    { name: "Attic", asked: inTheAttic.asked, problem: null },
    { name: "New", asked: null, view: null, problem: expect.stringMatching(/\S/u) },
  ]);
  const view = { search: "", filters: {} };
  await dora.call("staff.save_view", { ...newBookings, asked: allBookings, view });
  const repaired = await views(olga);
  expect(repaired).toMatchObject([
    { name: "Attic", asked: inTheAttic.asked },
    { name: "New", problem: null },
  ]);
  expect(repaired[1]?.asked).toEqual(allBookings);
  expect(repaired[1]?.view).toEqual(view);
  await dora.call("staff.delete_view", { id: newBookings.id, list: bookingList });
  expect(await views(olga)).toMatchObject([{ name: "Attic" }]);
  await expect(
    dora.call("staff.delete_view", { id: newBookings.id, list: bookingList }),
  ).rejects.toMatchObject({ code: "not_found" });
});

it("rejects a second view with the same name in a different case", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  await olga.call("staff.save_view", newBookings);
  const taken = { ...newBookings, id: "another", name: "new" };
  await expect(olga.call("staff.save_view", taken)).rejects.toMatchObject({
    code: "duplicate",
    fields: ["name"],
  });
  expect(await views(olga)).toMatchObject([{ id: newBookings.id, name: "New" }]);
});

it("finds a person by the end of their number, and nothing that somebody may not see", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  const { id } = await olga.call("accounts.create", {
    person: { email: "asha@home.example", name: "Asha Rao", mobile: "+230 5742-1186" },
    invite: false,
  });
  await olga.call("records.create", { collection: "rooms", id: "a", values: { name: "Asha's" } });
  const foundBy = async (studio: Studio, words: string) =>
    (await studio.call("find.everything", { words })).filter(({ items }) => items.length > 0);
  const person = { title: "Asha Rao", hint: "asha@home.example", opens: { place: "person", id } };
  expect(await foundBy(olga, "42 1186")).toMatchObject([{ label: "People", items: [person] }]);
  const room = { opens: { place: "entry", collection: "rooms", id: "a" } };
  expect(await foundBy(olga, "asha")).toMatchObject([{ items: [room] }, { items: [person] }]);
  const desk = await openAsColleague(olga, "Dora", "desk");
  expect(await foundBy(desk, "asha")).toMatchObject([{ label: "Rooms", items: [room] }]);
});

it("approves only the words that somebody has read in the list", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  const reviews = { collection: "reviews" };
  const change = async (id: string, values: { words?: string; likes?: number }) => {
    const { record } = await olga.call("records.open", { ...reviews, id });
    const { version } = record;
    await olga.call("records.change", { ...reviews, id, version, values });
  };
  for (const id of ["kind", "other", "liked"])
    await olga.call("records.create", { ...reviews, id, values: { words: id } });
  const asked = { ...allRooms, ...reviews, show: "for_review" } as const;
  const { seen } = await olga.call("records.list", {
    ...asked,
    limit: 25,
    cursor: null,
    total: true,
  });
  await change("other", { words: "Nobody has read this" });
  await change("liked", { likes: 1 });
  const chosen = { list: asked, ids: ["kind", "other", "liked"] as const, seen: seen ?? "" };
  const approve = async (selection: Parameters<typeof olga.callMany>[2]) =>
    olga.callMany("records.approve", reviews, selection, { id: crypto.randomUUID() });
  expect(await approve(chosen)).toMatchObject({ done: 2, refused: [{ id: "other" }] });
});
