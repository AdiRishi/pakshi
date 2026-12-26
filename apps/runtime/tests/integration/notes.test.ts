import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf, type Studio } from "../support/studio.ts";

const site = siteOf({
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  roles: {
    desk: { label: "Desk", can: ["bookings.edit", "activity.read"] },
    watcher: { label: "Watcher", can: ["activity.read"] },
  },
  collections: {
    bookings: { made: "records", owned: true, fields: { name: { kind: "text" } } },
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
  const [ofOlga, ofDora] = found.map(({ id }) => ({ id }));
  await expect(dora.call("notes.delete", ofOlga ?? { id: "" })).rejects.toMatchObject({
    code: "not_allowed",
  });
  await dora.call("notes.delete", ofDora ?? { id: "" });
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
  expect(log.items.map(({ says }) => says)).toContain("Wrote a note on Asha");
  expect(JSON.stringify(log)).not.toContain("wheelchair");
});

it("deletes the notes about a person and about what is theirs once somebody erases it", async () => {
  const { olga, accountId, book } = await openDesk();
  const person = { kind: "person", collection: null, id: accountId } as const;
  await book("monday");
  await book("tuesday");
  for (const about of [person, booking("monday"), booking("tuesday")])
    await olga.call("notes.write", { about, text: "Pays in cash." });

  await olga.call("records.delete", { collection: "bookings", id: "monday", forever: true });
  await book("monday");
  expect(await textsOf(olga, booking("monday"))).toEqual([]);
  expect(await textsOf(olga, person)).toEqual(["Pays in cash."]);

  await olga.call("accounts.delete", { id: accountId });
  const { id } = await olga.call("accounts.create", { person: { name: "Ravi" }, invite: false });
  await olga.call("records.create", {
    collection: "bookings",
    id: "wednesday",
    values: { name: "Ravi", accountId: id },
  });
  await expect(read(olga, person)).rejects.toMatchObject({ code: "not_found" });
});
