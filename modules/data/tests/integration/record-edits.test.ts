import { assert, expect, it } from "vitest";

import type { Change, Row } from "../../src/contract/index.ts";
import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const venues = ["Hall", "Garden"];
const bookings = (options: string[]) =>
  siteOf({
    bookings: collection(
      "records",
      { name: text, venue: { kind: "select", options } },
      { unique: [["name"]] },
    ),
  });
const original = { name: "Asa", venue: "Hall" };

async function closedHall() {
  const site = await openSite(bookings(venues));
  const { id } = await site.create("bookings", original);
  await site.release(bookings(["Garden"]));
  return { site, id };
}

it("keeps a retired venue on an ID edit and checks the version before comparing choices", async () => {
  const { site, id } = await closedHall();
  const target = { collection: "bookings", id };
  const { record } = await site.staff("records.open", target);
  const corrected = { name: "Asha", venue: "Hall" };
  await site.staff("records.change", { ...target, version: record.version, values: corrected });
  const saved = await site.update("bookings", id, { venue: "Hall" }, { venue: "Hall" });
  expect(saved).toMatchObject(corrected);
  assert(typeof saved.version === "string");
  await site.update("bookings", id, { venue: "Garden" }, { version: saved.version });
  await expect(
    site.update("bookings", id, corrected, { version: saved.version }),
  ).rejects.toMatchObject({
    code: "condition",
  });
  await expect(site.update("bookings", id, corrected)).rejects.toMatchObject({
    code: "invalid",
    fields: ["venue"],
  });
  expect(await site.get("bookings", id)).toMatchObject({ name: "Asha", venue: "Garden" });
});

it("reports only the malformed field beside a retained choice", async () => {
  const { site, id } = await closedHall();
  await expect(site.update("bookings", id, { name: 5, venue: "Hall" })).rejects.toMatchObject({
    code: "invalid",
    fields: ["name"],
  });
  expect(await site.get("bookings", id)).toMatchObject(original);
});

it("cannot copy a retired venue to another record or supply it to create or upsert", async () => {
  const { site } = await closedHall();
  const { id } = await site.create("bookings", { name: "Lea", venue: "Garden" });
  const invalid = { code: "invalid", fields: ["venue"] };
  await expect(site.update("bookings", id, { venue: "Hall" })).rejects.toMatchObject(invalid);
  await expect(site.create("bookings", { name: "Jay", venue: "Hall" })).rejects.toMatchObject(
    invalid,
  );
  await expect(
    site.write([
      {
        change: "upsert",
        collection: "bookings",
        id: "new",
        key: { name: "Asa" },
        values: { venue: "Hall" },
      },
    ]),
  ).rejects.toMatchObject(invalid);
});

it("compares with the owner's own record only", async () => {
  const owned = (options: string[]) =>
    siteOf({
      bookings: collection(
        "records",
        { name: text, venue: { kind: "select", options } },
        { owned: true },
      ),
    });
  const site = await openSite(owned(venues));
  const owner = signedInAs(await site.account("asha"));
  const other = signedInAs(await site.account("jay"));
  const { id } = await site.create("bookings", original, owner);
  await site.release(owned(["Garden"]));
  const values = { name: "Asha", venue: "Hall" };
  const change: Change = { change: "update", collection: "bookings", id, values, if: null };
  await expect(site.write([change], other)).rejects.toMatchObject({ code: "not_found" });
  expect(await site.write([change], owner)).toMatchObject([values]);
});

it("cannot reclaim a retired choice removed earlier in the batch", async () => {
  const { site, id } = await closedHall();
  const change = (values: Row): Change => ({
    change: "update",
    collection: "bookings",
    id,
    values,
    if: null,
  });
  const keep = change({ name: "Asha", venue: "Hall" });
  const move = change({ venue: "Garden" });
  await expect(site.write([move, keep])).rejects.toMatchObject({
    code: "invalid",
    fields: ["venue"],
  });
  expect(await site.get("bookings", id)).toMatchObject(original);
  await site.write([keep, move]);
  expect(await site.get("bookings", id)).toMatchObject({ name: "Asha", venue: "Garden" });
});

it("matches guests within the same party and keeps private values out of accidental replacements", async () => {
  const events = (options: string[], max: number) =>
    siteOf({
      events: collection("records", {
        parties: {
          kind: "list",
          max,
          fields: {
            guests: {
              kind: "list",
              fields: {
                name: text,
                venue: { kind: "select", options },
                code: { kind: "text", optional: true, private: true },
              },
            },
          },
        },
      }),
    });
  const site = await openSite(events(venues, 2));
  const first = { id: "one", guests: [{ id: "guest", ...original, code: "A9" }] };
  const second = { id: "two", guests: [{ id: "guest", name: "Lea", venue: "Garden" }] };
  const { id } = await site.create("events", { parties: [first, second] });
  await site.release(events(["Garden"], 1));
  const save = (parties: Row[]) => site.update("events", id, { parties });
  const edited = { id: "one", guests: [{ id: "guest", name: "Asha", venue: "Hall" }] };
  await expect(save([second, edited])).rejects.toMatchObject({
    code: "invalid",
    fields: ["parties"],
  });
  await expect(save([{ ...edited, id: "two" }])).rejects.toMatchObject({
    problems: [{ path: "parties.1.guests.1.venue" }],
  });
  await expect(save([{ id: "one", guests: [original] }])).rejects.toMatchObject({
    code: "invalid",
  });
  await expect(save([first, first])).rejects.toMatchObject({ code: "invalid" });
  const corrected = {
    id: "one",
    guests: [{ id: "guest", name: "Asha", venue: "Hall", code: "A9" }],
  };
  await save([second, corrected]);
  expect(await site.get("events", id, { withPrivate: true })).toMatchObject({
    parties: [second, corrected],
  });
});

it("keeps a choice across a stored field rename only on the same kind of block", async () => {
  const trips = (renamed: boolean) => {
    const fields = renamed
      ? ({ room: { kind: "select", options: ["Garden"], renamedFrom: "venue" } } as const)
      : ({ venue: { kind: "select", options: venues } } as const);
    const types = { visit: fields, lunch: fields };
    return siteOf({ trips: collection("records", { stops: { kind: "blocks", types } }) });
  };
  const site = await openSite(trips(false));
  const { id } = await site.create("trips", {
    stops: [{ id: "am", type: "visit", venue: "Hall" }],
  });
  await site.release(trips(true));
  const stop = { id: "am", type: "visit", room: "Hall" };
  expect(await site.update("trips", id, { stops: [stop] })).toMatchObject({ stops: [stop] });
  await expect(
    site.update("trips", id, { stops: [{ ...stop, type: "lunch" }] }),
  ).rejects.toMatchObject({
    problems: [{ path: "stops.1.room" }],
  });
});

it("checks membership changes against the new limit even when a retired choice remains", async () => {
  const trips = (options: string[], max: number) =>
    siteOf({
      trips: collection("records", { stops: { kind: "select", options, many: true, max } }),
    });
  const site = await openSite(trips([...venues, "Lake"], 3));
  const { id } = await site.create("trips", { stops: ["Hall", "Garden", "Lake"] });
  await site.release(trips(["Garden", "Lake", "Park"], 2));
  const save = (stops: string[]) => site.update("trips", id, { stops });
  expect(await save(["Lake", "Garden", "Hall", "Hall"])).toMatchObject({
    stops: ["Lake", "Garden", "Hall"],
  });
  await expect(save(["Lake", "Park", "Hall"])).rejects.toMatchObject({ code: "invalid" });
  expect(await save(["Hall", "Park"])).toMatchObject({ stops: ["Hall", "Park"] });
  await save(["Park"]);
  await expect(save(["Hall", "Park"])).rejects.toMatchObject({ code: "invalid" });
});

it("retains only the exact amount in a withdrawn currency inside a replacement group", async () => {
  const trips = (currencies: string[]) =>
    siteOf({
      trips: collection("records", {
        lunch: {
          kind: "group",
          fields: {
            name: text,
            fee: { kind: "amount", currencies },
            venue: { kind: "select", options: venues, default: "Garden" },
          },
        },
      }),
    });
  const site = await openSite(trips(["GBP", "EUR"]));
  const fee = { $money: [1500, "GBP"] };
  const { id } = await site.create("trips", { lunch: { ...original, fee } });
  await site.release(trips(["EUR"]));
  const lunch = { name: "Asha", fee };
  expect(await site.update("trips", id, { lunch })).toMatchObject({
    lunch: { ...lunch, venue: "Garden" },
  });
  await expect(
    site.update("trips", id, { lunch: { ...lunch, fee: { $money: [1600, "GBP"] } } }),
  ).rejects.toMatchObject({
    problems: [{ path: "lunch.fee" }],
  });
  await expect(site.create("trips", { lunch })).rejects.toMatchObject({ code: "invalid" });
});

it("retains earlier lengths and ranges without exempting arithmetic on another booking", async () => {
  const trips = (max: number) =>
    siteOf({
      trips: collection("records", {
        name: { kind: "text", maxLength: max },
        seats: { kind: "number", max },
      }),
    });
  const site = await openSite(trips(20));
  const group = { name: "School", seats: 12 };
  const { id } = await site.create("trips", group);
  const other = await site.create("trips", { name: "Jay", seats: 1 });
  await site.release(trips(4));
  const add = { change: "update", collection: "trips", id: other.id, if: null } as const;
  await site.write([
    { ...add, id, values: group },
    { ...add, values: { seats: { add: 1 } } },
  ]);
  expect(await site.get("trips", other.id)).toMatchObject({ seats: 2 });
  await expect(site.update("trips", id, { seats: 11 })).rejects.toMatchObject({
    code: "out_of_range",
  });
  await expect(site.update("trips", id, { seats: { add: -1 } })).rejects.toMatchObject({
    code: "out_of_range",
  });
  await expect(site.update("trips", id, { name: "Class" })).rejects.toMatchObject({
    code: "invalid",
  });
});

it("checks a rich text block in a quote by its own ID", async () => {
  const pages = (options: string[]) =>
    siteOf({
      pages: collection("records", {
        story: {
          kind: "richText",
          blocks: { speaker: { name: text, venue: { kind: "select", options } } },
        },
      }),
    });
  const story = (id: string, name: string) => {
    const attrs = { id, block: "speaker", values: { name, venue: "Hall" } };
    return {
      $text: {
        document: {
          type: "doc",
          content: [{ type: "blockquote", content: [{ type: "block", attrs }] }],
        },
      },
    };
  };
  const site = await openSite(pages(venues));
  const { id } = await site.create("pages", { story: story("a", "Asa") });
  await site.release(pages(["Garden"]));
  const corrected = { story: story("a", "Asha") };
  expect(await site.update("pages", id, corrected)).toMatchObject(corrected);
  await expect(site.update("pages", id, { story: story("b", "Asha") })).rejects.toMatchObject({
    problems: [{ path: "story.1.venue" }],
  });
});

it("checks current format and precision only when those fields are supplied", async () => {
  const contacts = (strict: boolean) =>
    siteOf({
      contacts: collection("records", {
        venue: { kind: "select", options: strict ? ["Garden"] : venues },
        email: strict ? { kind: "text", format: "email" } : text,
        hours: { kind: "number", decimals: strict ? 0 : 1 },
      }),
    });
  const site = await openSite(contacts(false));
  const values = { venue: "Hall", email: "asha", hours: 1.5 };
  const { id } = await site.create("contacts", values);
  await site.release(contacts(true));
  expect(await site.update("contacts", id, { venue: "Hall" })).toMatchObject(values);
  await expect(site.update("contacts", id, values)).rejects.toMatchObject({
    code: "invalid",
    fields: ["email", "hours"],
  });
});

it("runs the site's rule on corrections and reports a version conflict after a competing edit", async () => {
  const checked = (options: string[]) => {
    const base = bookings(options);
    return { ...base, handlers: { ...base.handlers, checks: ["bookings"] } };
  };
  let duringCheck: (() => Promise<void>) | undefined;
  const site = await openSite(checked(venues), undefined, [], {
    site: {
      send: async () => {
        await duringCheck?.();
        return Response.json({ ok: [duringCheck ? null : { refused: "Call the guest first." }] });
      },
    },
  });
  const { id } = await site.create("bookings", original);
  await site.release(checked(["Garden"]));
  const target = { collection: "bookings", id };
  const { record } = await site.staff("records.open", target);
  const save = (venue: string) =>
    site.staff("records.change", {
      ...target,
      version: record.version,
      values: { name: "Asha", venue },
    });
  await expect(save("Park")).rejects.toMatchObject({ code: "invalid", fields: ["venue"] });
  await expect(save("Hall")).rejects.toMatchObject({
    code: "invalid",
    message: "Call the guest first.",
  });
  duringCheck = async () => {
    await site.update("bookings", id, { venue: "Garden" });
  };
  await expect(save("Hall")).rejects.toMatchObject({ code: "condition" });
  await expect(save("Hall")).rejects.toMatchObject({ code: "condition" });
  expect(await site.get("bookings", id)).toMatchObject({ name: "Asa", venue: "Garden" });
});
