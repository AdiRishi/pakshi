import type { SiteDefinition } from "@repo/definition";
import { createStaffClient, StaffCallFailed } from "@repo/staff-client";
import { codeFrom } from "@repo/testing/authenticator";
import { expect, it } from "vitest";

import {
  handlersSeen,
  listing,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  type Studio,
} from "../support/studio.ts";

const site: SiteDefinition = siteOf({
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    fields: { mobile: { kind: "text", format: "phone", optional: true } },
  },
  roles: {
    desk: { label: "Desk", can: ["rooms.edit", "bookings.read", "activity.read"] },
    door: { label: "Door", can: ["bookings.read"] },
  },
  collections: {
    rooms: { made: "records", fields: { name: { kind: "text" } } },
    bookings: {
      made: "records",
      todo: { state: "New" },
      fields: {
        state: { kind: "select", options: ["New", "Done"] },
        roomId: { kind: "reference", to: "rooms" },
      },
    },
  },
});

it("does something to all that match but a few, and says why one stayed", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  const names = Array.from({ length: 45 }, (_, index) => `Room ${index + 10}`);
  for (const name of names)
    await olga.call("records.create", { collection: "rooms", id: name, values: { name } });
  const booking = { collection: "bookings", id: "asha" };
  const booked = await olga.call("records.create", {
    ...booking,
    values: { state: "New", roomId: "Room 12" },
  });
  expect(booked.isWaiting).toBe(true);

  const list = { collection: "rooms", show: "all", ...listing, search: "Room" } as const;
  const { items, total, nextCursor } = await olga.call("records.list", {
    ...list,
    limit: 10,
    total: true,
  });
  expect({ items: items.length, total }).toEqual({ items: 10, total: 45 });
  const next = await olga.call("records.list", { ...list, limit: 40, cursor: nextCursor });
  expect({ items: next.items.length, total: next.total }).toEqual({ items: 35, total: null });
  // A cursor only goes on with the question that it came from.
  await expect(
    olga.call("records.list", { ...list, search: "Attic", cursor: nextCursor }),
  ).rejects.toMatchObject({ code: "invalid" });

  const { limit: _, cursor: __, ...asked } = list;
  const id = crypto.randomUUID();
  const chosen = { list: asked, total: 45, except: ["Room 20", "Room 21"] };
  const desk = await openAsColleague(olga, "Dora", "desk");
  const remove = { collection: "rooms", forever: false };
  // Somebody added one while Dora was looking at the list.
  await expect(
    desk.callMany("records.delete", remove, { ...chosen, total: 44 }, { id }),
  ).rejects.toThrow("one more in this list");
  const progress: number[] = [];
  const done = await desk.callMany("records.delete", remove, chosen, {
    id,
    onProgress: (count) => progress.push(count),
  });
  expect(done).toMatchObject({ done: 42, refused: [{ id: "Room 12", name: "Room 12" }] });
  expect(progress.at(-1)).toBe(42);
  const left = await olga.call("records.list", { ...list, limit: 50 });
  expect(left.items.map(({ title }) => title).sort()).toEqual(["Room 12", "Room 20", "Room 21"]);

  // One line for all of it, and each room still has its own.
  const log = await olga.call("activity.list", { search: null, cursor: null, limit: 1 });
  expect(log.items).toMatchObject([
    { operation: "records.delete", by: { name: "Dora" }, together: { count: 42 } },
  ]);
  const room = { kind: "entry", collection: "rooms", id: "Room 30" };
  const own = await olga.call("activity.list", { thing: room, search: null, cursor: null });
  expect(own.items.map(({ operation }) => operation)).toEqual(["records.delete", "records.create"]);

  // The rights are those of one at a time.
  const bookings = { list: { ...asked, collection: "bookings" }, ids: ["asha"] } as const;
  const another = { id: crypto.randomUUID() };
  await expect(
    desk.callMany("records.delete", { collection: "bookings", forever: false }, bookings, another),
  ).rejects.toMatchObject({ code: "not_allowed" });
  // An ID of one collection means nothing in another.
  await expect(desk.callMany("records.delete", remove, bookings, another)).rejects.toMatchObject({
    code: "invalid",
  });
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
  };
  let requests = 0;
  const shaky = createStaffClient({
    send: (path, init) => {
      requests += 1;
      if (requests === 3) throw new TypeError("The connection is gone.");
      return olga.send(path, init);
    },
  });
  const finish = (studio: Pick<Studio, "callMany">, id: string) =>
    studio.callMany(
      "records.change",
      { collection: "bookings", values: { state: "Done" } },
      { list, total: 45, except: [] },
      { id },
    );
  const id = crypto.randomUUID();
  await expect(finish(shaky, id)).rejects.toBeInstanceOf(StaffCallFailed);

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
  await expect(finish(olga, crypto.randomUUID())).rejects.toThrow("43 fewer");
});

it("asks for a code before it touches the first of them", async () => {
  await openSite({
    ...site,
    payments: { currencies: { GBP: "stripe" } },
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
  });
  const olga = await openAsOwner();
  const ids = ["a", "b", "c"] as const;
  for (const id of ids)
    await olga.call("records.create", { collection: "rooms", id, values: { name: id } });
  const { address } = await olga.call("staff.connect_authenticator", {
    password: "correct horse battery",
  });
  await olga.call("staff.confirm_authenticator", { code: await codeFrom(address) });

  const asked: number[] = [];
  const withApp = createStaffClient({
    send: olga.send,
    askForCode: async () => {
      asked.push((await handlersSeen()).length);
      return codeFrom(address);
    },
  });
  const list = { collection: "rooms", show: "all", search: null, where: {}, orderBy: [] };
  const done = await withApp.callMany(
    "records.run_action",
    { collection: "rooms", action: "give-back", language: "en", input: {} },
    { list, ids },
    { id: crypto.randomUUID() },
  );
  expect({ asked, done }).toEqual({ asked: [0], done: { done: 3, refused: [] } });
  expect(await handlersSeen()).toHaveLength(3);
});

it("keeps a view for everybody who may see all that it names", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  await olga.call("records.create", { collection: "rooms", id: "a", values: { name: "Attic" } });
  const list = { operation: "records.list", collection: "bookings" };
  const asked = { collection: "bookings", show: "all", search: null, where: {}, orderBy: [] };
  const newOnes = {
    id: crypto.randomUUID(),
    list,
    name: "New",
    asked: { ...asked, where: { state: "New" } },
    view: { search: "", filters: { state: { choices: ["New"] } } },
    isCounted: true,
  };
  const inTheAttic = {
    ...newOnes,
    id: crypto.randomUUID(),
    name: "Attic",
    asked: { ...asked, where: { roomId: "a" } },
    view: { search: "", filters: { roomId: { choices: ["a"] } } },
  };
  await olga.call("staff.save_view", newOnes);
  await olga.call("staff.save_view", inTheAttic);
  const taken = { ...newOnes, id: crypto.randomUUID(), name: "new" };
  await expect(olga.call("staff.save_view", taken)).rejects.toMatchObject({ code: "duplicate" });

  const names = async (studio: Studio) =>
    (await studio.call("staff.views", { list })).map(({ name, asked: question }) => [
      name,
      question,
    ]);
  const all = [
    ["Attic", inTheAttic.asked],
    ["New", newOnes.asked],
  ];
  expect(await names(olga)).toEqual(all);
  // Wren sees bookings, and not the rooms that one of the views names.
  const wren = await openAsColleague(olga, "Wren", "door");
  expect(await names(wren)).toEqual([["New", newOnes.asked]]);
  const rooms = { operation: "records.list", collection: "rooms" };
  await expect(wren.call("staff.views", { list: rooms })).rejects.toMatchObject({
    code: "not_allowed",
  });
  const dora = await openAsColleague(olga, "Dora", "desk");
  expect(await names(dora)).toEqual(all);

  // Staff don't see the state any more, and without its filter the view would show everything.
  const { bookings } = site.collections;
  const { roomId } = bookings?.fields ?? {};
  await openSite({
    ...site,
    collections: {
      ...site.collections,
      bookings: {
        made: "records",
        fields: {
          state: { kind: "select", options: ["New", "Done"], staff: "hidden", default: "New" },
          ...(roomId && { roomId }),
        },
      },
    },
  });
  const found = await dora.call("staff.views", { list });
  expect(found).toMatchObject([
    { name: "Attic", problem: null },
    { name: "New", asked: null, view: null, problem: expect.stringContaining("any more") },
  ]);
  await dora.call("staff.save_view", { ...newOnes, asked });
  expect(await names(dora)).toEqual([
    ["Attic", inTheAttic.asked],
    ["New", asked],
  ]);
  await dora.call("staff.delete_view", { id: newOnes.id, list });
  const again = dora.call("staff.delete_view", { id: newOnes.id, list });
  await expect(again).rejects.toMatchObject({ code: "not_found" });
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
