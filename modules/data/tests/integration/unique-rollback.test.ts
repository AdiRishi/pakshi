import { expect, it } from "vitest";

import type { Change } from "../../src/contract/index.ts";
import {
  collection,
  creating,
  imageOf,
  openSite,
  photo,
  signedInAs,
  siteOf,
  text,
} from "../site.ts";

const fields = { code: text, receiver: text };
const original = siteOf({ tickets: collection("records", fields, { unique: [["code"]] }) });
const shared = siteOf({ tickets: collection("records", fields) });
const first = { release: 1 };

async function sharedTickets() {
  const site = await openSite(original);
  const asha = await site.create("tickets", { code: "G7", receiver: "Asha" });
  await site.release(shared);
  const tom = await site.create("tickets", { code: "G7", receiver: "Tom" });
  return { site, asha, tom };
}

const assign = (code: string, receiver: string): Change => ({
  change: "upsert",
  collection: "tickets",
  id: crypto.randomUUID(),
  key: { code },
  values: { receiver },
});

const ambiguous = { code: "duplicate", collection: "tickets", fields: ["code"] };

it("refuses an ambiguous lookup while other ticket codes still work", async () => {
  const { site } = await sharedTickets();
  await expect(site.get("tickets", { code: "G7" }, {}, first)).rejects.toMatchObject(ambiguous);
  const lee = await site.create("tickets", { code: "H8", receiver: "Lee" });
  expect(await site.get("tickets", { code: "H8" }, {}, first)).toEqual(lee);
});

it("refuses the whole batch if an upsert would change two tickets", async () => {
  const { site, asha, tom } = await sharedTickets();
  const extra = creating("tickets", { code: "H8", receiver: "Lee" });
  await expect(site.write([extra, assign("G7", "Uma")], first)).rejects.toMatchObject(ambiguous);
  expect(await site.get("tickets", asha.id)).toEqual(asha);
  expect(await site.get("tickets", tom.id)).toEqual(tom);
  expect(await site.get("tickets", extra.id)).toBeNull();
});

it("keeps a photo with the owner selected after a ticket code changes in the same batch", async () => {
  const tickets = collection(
    "records",
    { code: text, photo: { kind: "image", optional: true } },
    { owned: true },
  );
  const site = await openSite(siteOf({ tickets: { ...tickets, unique: [["code"]] } }));
  const asha = await site.create("tickets", { code: "G7" }, signedInAs(await site.account("asha")));
  await site.release(siteOf({ tickets }));
  const tomId = await site.account("tom");
  const tom = await site.create("tickets", { code: "G7" }, signedInAs(tomId));
  const [, saved] = await site.write(
    [
      { change: "update", collection: "tickets", id: asha.id, values: { code: "G8" }, if: null },
      {
        change: "upsert",
        collection: "tickets",
        id: "unused",
        key: { code: "G7" },
        values: { accountId: tomId, photo: { $file: 0 } },
      },
    ],
    { ...first, files: [photo("tom.png")] },
  );
  expect(saved).toMatchObject({ id: tom.id, photo: { $image: { width: 1, height: 2 } } });
  const attached = imageOf(saved?.photo);
  await expect(
    site.create("tickets", { code: "G9", photo: attached }, signedInAs(tomId)),
  ).resolves.toMatchObject({ photo: attached });
});

it("blocks rollback until staff repair the conflicting ticket by ID", async () => {
  const { site, asha, tom } = await sharedTickets();
  await expect(site.activate(1)).rejects.toMatchObject({ code: "invalid" });
  await site.update("tickets", tom.id, { code: "G8" });
  site.clock.now += 1000;
  await site.activate(1);
  expect(await site.get("tickets", { code: "G7" })).toEqual(asha);
  expect(await site.get("tickets", { code: "G8" })).toMatchObject({ id: tom.id, receiver: "Tom" });
});

it("checks a formerly live definition against current tickets before preparing it again", async () => {
  const { site } = await sharedTickets();
  await expect(site.prepareRelease(original)).rejects.toMatchObject({ code: "invalid" });
});

it("lets two compatible releases assign the same ticket without creating another one", async () => {
  const site = await openSite(original);
  await site.release({ ...original, name: "New box office" });
  const [[older], [newer]] = await Promise.all([
    site.write([assign("G7", "Asha")], first),
    site.write([assign("G7", "Tom")]),
  ]);
  expect(older).toMatchObject({ receiver: "Asha" });
  expect(newer).toMatchObject({ id: older?.id, receiver: "Tom" });
  expect(await site.count("tickets")).toBe(1);
});

it("refuses an older writer's duplicate without making the live ticket ambiguous", async () => {
  const site = await openSite(shared);
  await site.release(original);
  const asha = await site.create("tickets", { code: "G7", receiver: "Asha" });
  await expect(
    site.create("tickets", { code: "G7", receiver: "Tom" }, first),
  ).rejects.toMatchObject(ambiguous);
  expect(await site.get("tickets", { code: "G7" })).toEqual(asha);
  expect(await site.count("tickets")).toBe(1);
});

it("checks a renamed unique key after the whole batch and lets two tickets trade codes", async () => {
  const site = await openSite(shared);
  const asha = await site.create("tickets", { code: "G7", receiver: "Asha" });
  const tom = await site.create("tickets", { code: "H8", receiver: "Tom" });
  await site.release(
    siteOf({
      tickets: collection(
        "records",
        {
          seat: { kind: "text", renamedFrom: "code" },
          receiver: text,
        },
        { unique: [["seat"]] },
      ),
    }),
  );
  const move = (id: string, code: string): Change => ({
    change: "update",
    collection: "tickets",
    id,
    values: { code },
    if: null,
  });
  await expect(site.write([move(tom.id, "G7")], first)).rejects.toMatchObject({
    code: "duplicate",
    fields: ["seat"],
  });
  await site.write([move(tom.id, "G7"), move(asha.id, "H8")], first);
  expect(await site.get("tickets", { seat: "G7" })).toMatchObject({ id: tom.id });
  expect(await site.get("tickets", { seat: "H8" })).toMatchObject({ id: asha.id });
});

it("checks a unique default that the older writer cannot supply", async () => {
  const site = await openSite(siteOf({ tickets: collection("records", { receiver: text }) }));
  await site.release(
    siteOf({
      tickets: collection(
        "records",
        { receiver: text, code: { kind: "text", default: "G7" } },
        { unique: [["code"]] },
      ),
    }),
  );
  const asha = await site.create("tickets", { receiver: "Asha" }, first);
  await expect(site.create("tickets", { receiver: "Tom" }, first)).rejects.toMatchObject(ambiguous);
  expect(await site.get("tickets", { code: "G7" })).toMatchObject({ id: asha.id });
});
