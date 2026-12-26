import { shopCollections } from "@repo/definition";
import { expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  advanceTo,
  settle,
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
    ...shopCollections(shop, "GBP"),
    bookings: { made: "records", owned: true, fields: { name: { kind: "text" } } },
    visits: { made: "records", fields: { name: { kind: "text" } } },
    calls: { made: "records", retain: "10 days", fields: { name: { kind: "text" } } },
    pages: { made: "content", fields: { title: { kind: "text" } } },
    ...shopCollections(shop, "GBP"),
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

it("keeps no note about what is deleted for good, in whichever way that happens", async () => {
  const { olga, accountId: asha, book } = await openDesk();
  const add = (collection: string, id: string) =>
    olga.call("records.create", { collection, id, values: { name: id } });
  const ask = async (name: string) => {
    const { id } = await olga.call("money.ask", {
      title: "Hay",
      amount: { $money: [1000, "GBP"] },
      buyer: { name, email: `${name.toLowerCase()}@home.example` },
      language: null,
      due: null,
      sends: false,
      once: name,
    });
    return id;
  };
  const order = async (id: string, status: string, email: string) => {
    await rows(
      `INSERT INTO shop_orders (id, secret, status, language, return_to, came_from, email,
        currency, updated_at) VALUES (?, ?, ?, 'en', '', '', ?, 'GBP', ?)`,
      id,
      id,
      status,
      email,
      Date.now(),
    );
    return id;
  };
  const { id: ines } = await olga.call("accounts.create", {
    person: { name: "Ines", email: "ines@home.example" },
    invite: false,
  });

  await book("cleared");
  await book("of-asha");
  await add("visits", "in-the-bin");
  await add("visits", "stays");
  await add("calls", "too-old");
  const page = "fair";
  const { revision } = await olga.call("content.save_draft", {
    collection: "pages",
    id: page,
    revision: null,
    language: "en",
    values: { title: "Fair" },
    seo: { title: null, description: null, image: null },
  });
  const unpaid = await order("left", "draft", "nobody@home.example");
  const asGuest = await order("as-guest", "placed", "ines@home.example");
  await rows(
    "UPDATE shop_orders SET person_id = ?, number = 1, paid_at = 1, released_at = 1, paid_once = 1, fulfilment_state = 'sent' WHERE id = ?",
    ines,
    asGuest,
  );
  const forgotten = await ask("Nobody");
  await rows(
    "UPDATE payments SET goods = ?, state = 'closed', closed_because = 'other_buyer' WHERE id = ?",
    unpaid,
    forgotten,
  );
  const things = [
    { kind: "person", collection: null, id: asha },
    { kind: "entry", collection: "bookings", id: "cleared" },
    { kind: "entry", collection: "bookings", id: "of-asha" },
    { kind: "entry", collection: "visits", id: "in-the-bin" },
    { kind: "entry", collection: "calls", id: "too-old" },
    { kind: "entry", collection: "pages", id: page },
    { kind: "order", collection: null, id: unpaid },
    { kind: "payment", collection: null, id: forgotten },
    // What somebody bought before they had an account, with the address that it has now.
    { kind: "order", collection: null, id: asGuest },
    { kind: "payment", collection: null, id: await ask("Ines") },
  ] as const;
  for (const about of things) await olga.call("notes.write", { about, text: "Pays in cash." });
  const stays = { kind: "entry", collection: "visits", id: "stays" } as const;
  await olga.call("notes.write", { about: stays, text: "Ring twice." });

  await olga.call("records.delete", { collection: "bookings", id: "cleared", forever: true });
  await olga.call("records.delete", { collection: "visits", id: "in-the-bin", forever: false });
  await olga.call("content.delete", { collection: "pages", id: page, revision });
  for (const id of [asha, ines]) await olga.call("accounts.delete", { id });
  // What is too old goes in the first night, and what is in the bin after 30 days.
  for (const days of [11, 45]) {
    await advanceTo(Date.now() + days * 86_400_000);
    await settle();
  }
  expect(await rows("SELECT thing_id, text FROM pakshi_notes")).toEqual([
    { thing_id: "stays", text: "Ring twice." },
  ]);
});
