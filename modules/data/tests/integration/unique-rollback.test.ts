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

it("keeps the current renderer available for repair by ID before a rollback", async () => {
  const caption = { words: text };
  const articles = (extra: boolean) =>
    siteOf({
      articles: collection("records", {
        sections: { kind: "blocks", types: extra ? { caption, byline: caption } : { caption } },
      }),
    });
  const site = await openSite(articles(false));
  await site.release(articles(true));
  const sections = (type: string) => [{ id: "author", type, words: "Asha" }];
  const article = await site.create("articles", { sections: sections("byline") });
  site.clock.now += 1000;
  await expect(site.activate(1)).rejects.toThrow(/articles\.sections.*Migrate/u);
  expect(await site.get("articles", article.id)).toEqual(article);
  await site.update("articles", article.id, { sections: sections("caption") });
  await site.activate(1);
  expect(await site.get("articles", article.id)).toMatchObject({ sections: sections("caption") });
});

it("rechecks a required guest name after a rollback and repair", async () => {
  const bookings = (optional: boolean) =>
    siteOf({
      bookings: collection("records", {
        guests: { kind: "list", fields: { name: { kind: "text", optional } } },
      }),
    });
  const site = await openSite(bookings(true));
  const next = await site.prepareRelease(bookings(false));
  const { id } = await site.create("bookings", { guests: [{ id: "one" }] });
  await expect(site.activate(next)).rejects.toThrow("bookings.guests.name");
  const guests = [{ id: "one", name: "Asha" }];
  await site.update("bookings", id, { guests });
  await site.activate(next);
  site.clock.now += 1000;
  await site.activate(1);
  await site.update("bookings", id, { guests: [{ id: "one", name: " " }] });
  site.clock.now += 1000;
  await expect(site.activate(next)).rejects.toThrow("bookings.guests.name");
  await site.update("bookings", id, { guests });
  await site.activate(next);
  expect(await site.get("bookings", id)).toMatchObject({ guests });
});

it("does not use another candidate's check of the same table", async () => {
  const stays = (field?: string) =>
    siteOf({
      stays: collection("records", {
        name: { kind: "text", optional: field !== "name" },
        venue: { kind: "text", optional: field !== "venue" },
      }),
    });
  const site = await openSite(stays());
  const venue = await site.prepareRelease(stays("venue"));
  const name = await site.prepareRelease(stays("name"));
  const { id } = await site.create("stays", { name: "Asha" });
  await expect(site.activate(venue)).rejects.toThrow("stays.venue");
  await site.activate(name);
  expect(await site.get("stays", id)).toMatchObject({ name: "Asha", venue: null });
});

it("undoes email folding when a late duplicate stops activation", async () => {
  const site = await openSite(
    siteOf({
      tickets: collection("records", { code: text, email: text }),
    }),
  );
  const next = await site.prepareRelease(
    siteOf({
      tickets: collection(
        "records",
        {
          code: text,
          email: { kind: "text", format: "email" },
        },
        { unique: [["code"]] },
      ),
    }),
  );
  const first = await site.create("tickets", { code: "A", email: "Tom@example.com" });
  const second = await site.create("tickets", { code: "A", email: "Ann@example.com" });
  await expect(site.activate(next)).rejects.toThrow(/tickets.*code/u);
  expect(await site.get("tickets", first.id)).toEqual(first);
  await site.update("tickets", second.id, { code: "B" });
  await site.activate(next);
  expect(await site.get("tickets", first.id)).toMatchObject({ email: "tom@example.com" });
});

async function ticketsByEmail() {
  const tickets = (format?: "email") =>
    siteOf({
      tickets: collection(
        "records",
        { email: { kind: "text", ...(format && { format }) }, code: text },
        { unique: [["email"]] },
      ),
    });
  const site = await openSite(tickets());
  await site.release(tickets("email"));
  return site;
}

it("finds a ticket by email as soon as an older site saves the address as text", async () => {
  const site = await ticketsByEmail();
  const { id } = await site.create("tickets", { email: "Tom@Example.com", code: "G7" }, first);
  expect(await site.get("tickets", { email: "tom@example.com" })).toMatchObject({
    id,
    email: "tom@example.com",
    code: "G7",
  });
  await expect(
    site.create("tickets", { email: "TOM@example.com", code: "H8" }),
  ).rejects.toMatchObject({
    code: "duplicate",
    fields: ["email"],
  });
});

it("rejects an older site's edit that would reuse another ticket's email", async () => {
  const site = await ticketsByEmail();
  await site.create("tickets", { email: "tom@example.com", code: "G7" });
  const ticket = await site.create("tickets", { email: "ann@example.com", code: "H8" });
  const values = { email: "Tom@Example.com" };
  await expect(
    site.write(
      [{ change: "update", collection: "tickets", id: ticket.id, values, if: null }],
      first,
    ),
  ).rejects.toMatchObject({ code: "duplicate", fields: ["email"] });
  expect(await site.get("tickets", ticket.id)).toEqual(ticket);
});

it("returns the ticket an older site upserts by a mixed-case address", async () => {
  const site = await ticketsByEmail();
  const key = { email: "Tom@Example.com" };
  const values = { code: "G7" };
  const [saved] = await site.write(
    [{ change: "upsert", collection: "tickets", id: "tom", key, values }],
    first,
  );
  expect(saved).toMatchObject({ id: "tom", email: "tom@example.com" });
  expect(await site.get("tickets", { email: "tom@example.com" })).toEqual(saved);
});

it("lowercases a renamed private form address without exposing it or changing the sender's name", async () => {
  const site = await openSite(
    siteOf({
      enquiries: collection("form", { name: text, reply: { kind: "text", private: true } }),
    }),
  );
  await site.release(
    siteOf({
      enquiries: collection("form", {
        name: text,
        address: { kind: "text", format: "email", renamedFrom: "reply", private: true },
      }),
    }),
  );
  const { id } = await site.create("enquiries", { name: "Tom", reply: "Tom@Example.com" }, first);
  expect(await site.get("enquiries", id)).not.toHaveProperty("address");
  expect(await site.get("enquiries", id, { withPrivate: true })).toMatchObject({
    name: "Tom",
    address: "tom@example.com",
  });
});
