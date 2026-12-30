import { shopCollections } from "@repo/definition";
import { assert, expect, it } from "vitest";

import { rows } from "../support/database.ts";
import { orderSongbook, payForSongbook, stockSongbooks } from "../support/orders.ts";
import {
  advanceTo,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  type Studio,
} from "../support/studio.ts";

const shop = { deliverTo: ["GB"], fields: {} };
const site = siteOf({
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  payments: { currencies: { GBP: "stripe" } },
  shop,
  roles: {
    desk: { label: "Desk", can: ["bookings.edit", "activity.read"] },
    watcher: { label: "Watcher", can: ["activity.read"] },
  },
  collections: {
    bookings: { made: "records", owned: true, fields: { name: { kind: "text" } } },
    visits: { made: "records", fields: { name: { kind: "text" } } },
    calls: { made: "records", retain: "10 days", fields: { name: { kind: "text" } } },
    pages: { made: "content", fields: { title: { kind: "text" } } },
    ...shopCollections(shop),
  },
});

async function openDesk() {
  await openSite(site);
  const olga = await openAsOwner("Olga");
  const { id: accountId } = await olga.call("accounts.create", {
    person: { name: "Asha Rao" },
    invite: false,
  });
  const book = (id: string) =>
    olga.call("records.create", {
      collection: "bookings",
      id,
      values: { name: "Asha", accountId },
    });
  return { olga, accountId, book };
}
const booking = (id: string) => ({ kind: "entry", collection: "bookings", id }) as const;
const textsOf = async (studio: Studio, about: Parameters<typeof read>[1]) =>
  (await read(studio, about)).map(({ text }) => text);
const read = (
  studio: Studio,
  about: ReturnType<typeof booking> | { kind: "person"; collection: null; id: string },
) => studio.call("notes.list", { about });

it("shows notes to whoever may see what they are about, and lets them delete their own", async () => {
  const { olga, accountId, book } = await openDesk();
  await book("monday");
  const about = booking("monday");
  const dora = await openAsColleague(olga, "Dora", "desk");
  await dora.call("notes.write", { about, text: "Comes with a wheelchair.\n" });
  await olga.call("notes.write", { about, text: "Called her back." });
  const found = await read(dora, about);
  expect(found).toMatchObject([
    { by: "Olga", text: "Called her back.", canDelete: false },
    { by: "Dora", text: "Comes with a wheelchair.", canDelete: true },
  ]);
  const [ofOlga = "", ofDora = ""] = found.map(({ id }) => id);
  await expect(dora.call("notes.delete", { about, id: ofOlga })).rejects.toMatchObject({
    code: "not_allowed",
  });
  await dora.call("notes.delete", { about, id: ofDora });
  expect(await textsOf(olga, about)).toEqual(["Called her back."]);

  const will = await openAsColleague(olga, "Will", "watcher");
  const notAllowed = { code: "not_allowed" };
  await expect(read(will, about)).rejects.toMatchObject(notAllowed);
  await expect(will.call("notes.write", { about, text: "Hello" })).rejects.toMatchObject(
    notAllowed,
  );
  await expect(
    read(dora, { kind: "person", collection: null, id: accountId }),
  ).rejects.toMatchObject(notAllowed);

  const log = await dora.call("activity.list", { search: "Asha", cursor: null, limit: 10 });
  expect(log.items).toMatchObject([
    { says: "Deleted a note on Asha", thing: { isGone: false } },
    { says: "Wrote a note on Asha" },
    { says: "Wrote a note on Asha" },
    {},
  ]);
  expect(JSON.stringify(log)).not.toContain("wheelchair");
});

const day = 86_400_000;

// A missing subject already makes notes.list refuse, even if its private notes survived.
const keptNotes = async () =>
  (await rows("SELECT text FROM pakshi_notes ORDER BY text")).map((row) => row["text"]);

it("erases notes with a booking or account and keeps unrelated visits", async () => {
  const { olga, accountId, book } = await openDesk();
  await book("cleared");
  await book("of-asha");
  const stays = { kind: "entry", collection: "visits", id: "stays" } as const;
  await olga.call("records.create", {
    collection: "visits",
    id: stays.id,
    values: { name: "Ravi" },
  });
  await olga.call("notes.write", { about: stays, text: "Ring twice." });
  const asha = { kind: "person", collection: null, id: accountId } as const;
  await olga.call("notes.write", { about: asha, text: "Call Asha." });
  await olga.call("notes.write", { about: booking("cleared"), text: "Tuesday." });
  await olga.call("notes.write", { about: booking("of-asha"), text: "Wednesday." });

  expect(await textsOf(olga, booking("cleared"))).toEqual(["Tuesday."]);
  await olga.call("records.delete", { collection: "bookings", id: "cleared", forever: true });
  expect(await keptNotes()).toEqual(["Call Asha.", "Ring twice.", "Wednesday."]);
  await olga.call("accounts.delete", { id: accountId });
  expect(await keptNotes()).toEqual(["Ring twice."]);
  expect(await olga.call("notes.list", { about: stays })).toMatchObject([{ text: "Ring twice." }]);
});

it("removes notes on expired calls before notes on visits and pages in the bin", async () => {
  const { olga } = await openDesk();
  const start = Date.now();
  const call = { kind: "entry", collection: "calls", id: "call" } as const;
  const visit = { kind: "entry", collection: "visits", id: "visit" } as const;
  const page = { kind: "entry", collection: "pages", id: "fair" } as const;
  const stays = { ...visit, id: "stays" };
  for (const { collection, id } of [call, visit, stays])
    await olga.call("records.create", { collection, id, values: { name: id } });
  const { revision } = await olga.call("content.save_draft", {
    collection: page.collection,
    id: page.id,
    revision: null,
    language: "en",
    values: { title: "Fair" },
    seo: null,
  });
  for (const about of [call, visit, page, stays])
    await olga.call("notes.write", { about, text: about.id });
  await olga.call("records.delete", { collection: visit.collection, id: visit.id, forever: false });
  await olga.call("content.delete", { collection: page.collection, id: page.id, revision });
  await advanceTo(start + 8 * day);
  expect(await keptNotes()).toEqual(["call", "fair", "stays", "visit"]);
  await advanceTo(start + 11 * day);
  expect(await keptNotes()).toEqual(["fair", "stays", "visit"]);
  await advanceTo(start + 28 * day);
  expect(await keptNotes()).toEqual(["fair", "stays", "visit"]);
  await advanceTo(start + 32 * day);
  expect(await keptNotes()).toEqual(["stays"]);
});

it("erases a guest's order and payment notes separately from abandoned orders", async () => {
  const { olga } = await openDesk();
  await stockSongbooks(olga);
  const paid = await orderSongbook(olga, "Ines");
  await payForSongbook(paid.url);
  await olga.call("orders.send", { id: paid.id, tracking: null });
  const unpaid = await orderSongbook(olga, "Ravi");
  const start = Date.now();
  for (const [order, name] of [
    [paid, "Ines"],
    [unpaid, "Ravi"],
  ] as const) {
    await olga.call("notes.write", {
      about: { kind: "order", collection: null, id: order.id },
      text: `${name} order`,
    });
    await olga.call("notes.write", {
      about: { kind: "payment", collection: null, id: order.payment },
      text: `${name} payment`,
    });
  }
  expect(await keptNotes()).toEqual(["Ines order", "Ines payment", "Ravi order", "Ravi payment"]);
  const [ines] = (await olga.call("accounts.list", { search: "ines@home.example", cursor: null }))
    .items;
  assert.isDefined(ines);
  await olga.call("accounts.delete", { id: ines.id });
  expect(await keptNotes()).toEqual(["Ravi order", "Ravi payment"]);
  await advanceTo(start + 28 * day);
  expect(await keptNotes()).toEqual(["Ravi order", "Ravi payment"]);
  await advanceTo(start + 35 * day);
  expect(await keptNotes()).toEqual([]);
});
