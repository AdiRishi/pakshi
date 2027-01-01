import type {
  CollectionDefinition,
  FieldDefinition,
  Fields,
  SiteDefinition,
} from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { dataModule } from "../../src/runtime.ts";
import { randomFrom } from "../random.ts";
import { collection, linkOf, signedInAs, openSite, siteOf, text } from "../site.ts";

type Random = ReturnType<typeof randomFrom>;
const optional = true;
/** A value for each kind of field, in the form in which the site sends and gets it. */
const kinds: { readonly field: FieldDefinition; readonly value: (random: Random) => Json }[] = [
  { field: { kind: "text" }, value: (random) => random.pick(["one", "two", "three"]) },
  {
    field: { kind: "select", options: ["one", "two"] },
    value: (random) => random.pick(["one", "two"]),
  },
  { field: { kind: "number" }, value: (random) => random.below(5) },
  {
    field: { kind: "money", currency: "GBP" },
    value: (random) => ({ $money: [random.below(5), "GBP"] }),
  },
  {
    field: { kind: "money", currency: "INR" },
    value: (random) => ({ $money: [random.below(5), "INR"] }),
  },
  { field: { kind: "boolean" }, value: (random) => random.chance(0.5) },
  { field: { kind: "date" }, value: (random) => `2027-01-0${1 + random.below(5)}` },
  {
    field: { kind: "datetime" },
    value: (random) => ({ $date: `2027-01-0${1 + random.below(5)}T00:00:00.000Z` }),
  },
  { field: { kind: "time" }, value: (random) => `1${random.below(5)}:30` },
  {
    field: { kind: "select", many: true, options: ["a", "b"] },
    value: (random) => random.pick([["a"], ["a", "b"], []]),
  },
  {
    field: { kind: "list", fields: { size: { kind: "number" } } },
    value: (random) => [{ id: "x", size: random.below(5) }],
  },
];
const valueFor = (field: FieldDefinition, random: Random) => {
  const same = (one: FieldDefinition) =>
    one.kind === field.kind &&
    (one.kind !== "money" || meaningOf("", one) === meaningOf("", field)) &&
    (one.kind !== "select" || field.kind !== "select" || one.many === field.many);
  const kind = kinds.find((one) => same(one.field));
  if (!kind) throw new Error(`There is no value for ${field.kind}.`);
  return kind.value(random);
};

/** Two fields share their values if they have the same name and hold the same kind of thing. */
const meaningOf = (name: string, field: FieldDefinition) =>
  JSON.stringify([
    name,
    field.kind === "select" && !field.many ? "text" : field.kind,
    field.kind === "money" ? field.currency : "",
  ]);

const emptyOf = (field: FieldDefinition): Json => {
  // A list without items reads as an empty one, also where it is optional.
  if (field.kind === "list") return [];
  if ("optional" in field && field.optional) return null;
  if ("default" in field && field.default !== undefined) return field.default;
  if (field.kind === "boolean") return false;
  return field.kind === "select" && field.many ? [] : null;
};

/** What every release should find, as a plain list of what was written. */
type Written = Map<string, Map<string, Json>>;
const expected = (fields: Fields, record: ReadonlyMap<string, Json>): Row =>
  Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [
      name,
      record.get(meaningOf(name, field)) ?? emptyOf(field),
    ]),
  );

const names = Array.from({ length: 8 }, (_, index) => `field${"ABCDEFGH"[index]}`);

const isSingle = (field: FieldDefinition) =>
  field.kind !== "list" && !(field.kind === "select" && field.many);

const without = (fields: Fields, name: string): Fields =>
  Object.fromEntries(Object.entries(fields).filter(([key]) => key !== name));

/** One edit that a developer could make. */
function edit(
  random: Random,
  before: CollectionDefinition,
  older: readonly CollectionDefinition[],
): CollectionDefinition {
  const { made, fields } = before;
  const name = random.pick(Object.keys(fields));
  const field = fields[name] ?? text;
  const free = random.chance(0.8)
    ? `${random.pick(names)}${random.below(1000)}`
    : random.pick(names);
  const fresh = () => {
    const { field: chosen } = random.pick(kinds);
    const isOptional = random.chance(0.4) && chosen.kind !== "boolean";
    return isOptional ? { ...chosen, optional } : chosen;
  };
  switch (random.below(8)) {
    case 0:
      return { ...before, fields: { ...fields, [free]: fresh() } };
    case 1:
      return Object.keys(fields).length > 1 ? { made, fields: without(fields, name) } : before;
    case 2:
    case 3:
      return { made, fields: { ...without(fields, name), [free]: field } };
    case 4:
      return { made, fields: { ...fields, [name]: fresh() } };
    case 5: {
      if (field.kind === "boolean" || field.kind === "slug" || field.kind === "privateLink")
        return before;
      return { ...before, fields: { ...fields, [name]: { ...field, optional: !field.optional } } };
    }
    case 6:
      return {
        made,
        fields,
        capacity: random.chance(0.5) ? [{ max: 100_000 }] : [],
        unique: isSingle(field) && field.kind !== "money" ? [[name]] : [],
        indexes: isSingle(field) ? [[name]] : [],
      };
    default:
      return random.pick([before, ...older]);
  }
}

function duplicateKeys(definition: CollectionDefinition, written: Written) {
  return definition.unique?.some((rule) => {
    const keys = [...written.values()].flatMap((record) => {
      const row = expected(definition.fields, record);
      const key = rule.map((field) => row[field]);
      return key.includes(null) ? [] : [JSON.stringify(key)];
    });
    return new Set(keys).size < keys.length;
  });
}

function repair(
  definition: CollectionDefinition,
  written: Written,
): CollectionDefinition | undefined {
  if (duplicateKeys(definition, written)) return { ...definition, unique: [] };
  const { fields } = definition;
  for (const [name, field] of Object.entries(fields)) {
    if (
      field.kind === "boolean" ||
      field.kind === "slug" ||
      field.kind === "privateLink" ||
      field.optional
    )
      continue;
    const missing = [...written.values()].some((record) => {
      const value = expected({ [name]: field }, record)[name];
      return value === null || (Array.isArray(value) && !value.length);
    });
    if (missing)
      return { ...definition, fields: { ...fields, [name]: { ...field, optional: true } } };
  }
}

it("survives hundreds of edits with two releases at once, and loses nothing", async () => {
  const random = randomFrom(20_270_101);
  let live = collection("records", { fieldA: text });
  const site = await openSite(siteOf({ things: live }));
  const written: Written = new Map();
  let releases = [{ number: 1, definition: live }];

  const write = async (definition: CollectionDefinition, release: number) => {
    const given = Object.entries(definition.fields).filter(
      ([, field]) => emptyOf(field) === null || random.chance(0.6),
    );
    const values = Object.fromEntries(
      given.map(([name, field]) => [name, valueFor(field, random)]),
    );
    const old = random.chance(0.5) ? random.pick([...written.keys(), ""]) : "";
    const id = old || crypto.randomUUID();
    const change = { collection: "things", id, values };
    const record = new Map(written.get(id));
    for (const [name, field] of Object.entries(definition.fields)) {
      const value = values[name] ?? (old ? undefined : emptyOf(field));
      if (value !== undefined) record.set(meaningOf(name, field), value);
    }
    const asLive = expected(live.fields, record);
    const missing = Object.entries(live.fields).flatMap(([name, field]) => {
      if ("optional" in field && field.optional) return [];
      const value = asLive[name];
      return value === null || (Array.isArray(value) && !value.length) ? [name] : [];
    });
    let refused: readonly string[] | undefined;
    try {
      await site.write(
        [old ? { ...change, change: "update", if: null } : { ...change, change: "create" }],
        { release },
      );
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      if (error.code === "duplicate") return;
      if (error.code !== "invalid" || !error.fields?.length) throw error;
      refused = error.fields;
    }
    expect(refused).toEqual(missing.length ? missing : undefined);
    if (!refused) written.set(id, record);
  };
  const compare = async (definition: CollectionDefinition, release: number) => {
    const { items } = await site.list("things", {}, { release });
    const found = new Map(items.map((item) => [item.id, item]));
    expect(found.size).toBe(written.size);
    for (const [id, record] of written)
      expect(found.get(id)).toMatchObject(expected(definition.fields, record));
  };

  let lastBeforeGap = 0;
  for (let step = 0; step < 300; step += 1) {
    site.clock.now += 1000;
    if (step % 150 === 140) {
      lastBeforeGap = releases.length - 1;
      site.clock.now += 40 * 86_400_000;
    }
    let next = edit(
      random,
      live,
      releases.map(({ definition }) => definition),
    );
    let number: number | undefined;
    while (number === undefined)
      try {
        number = await site.prepareRelease(siteOf({ things: next }));
      } catch (error) {
        if (!(error instanceof Refusal) || error.code !== "invalid") throw error;
        const repaired = repair(next, written);
        if (!repaired) throw error;
        next = repaired;
      }
    const before = releases.at(-1);
    releases.push({ number, definition: next });
    // The live site goes on while the next one is being tested.
    if (before) await write(before.definition, before.number);
    await write(next, number);
    if (before) await compare(before.definition, before.number);
    await compare(next, number);

    const [name, field] = random.pick(Object.entries(next.fields));
    // Amounts and times can only be compared, and lists not even that.
    const canEqual = isSingle(field) && field.kind !== "money" && field.kind !== "datetime";
    const wanted = canEqual ? valueFor(field, random) : null;
    const { items } = await site.list(
      "things",
      { where: canEqual ? { [name]: wanted } : {} },
      { release: number },
    );
    const same = [...written].filter(
      ([, record]) => !canEqual || expected({ [name]: field }, record)[name] === wanted,
    );
    expect(new Set(items.map(({ id }) => id))).toEqual(new Set(same.map(([id]) => id)));
    let repaired = repair(next, written);
    const refusal = await site.activate(number).catch((error: Error) => {
      if (error instanceof Refusal) return error.code;
      throw error;
    });
    expect(refusal).toBe(repaired ? "invalid" : undefined);
    if (repaired) {
      do {
        next = repaired;
        repaired = repair(next, written);
      } while (repaired);
      number = await site.prepareRelease(siteOf({ things: next }));
      releases.push({ number, definition: next });
      await site.activate(number);
    }
    live = next;
    if (written.size > 25) {
      const id = random.pick([...written.keys()]);
      await site.delete("things", id);
      written.delete(id);
    }

    if (step % 150 === 149) {
      await site.runJob("data.tidy", {});
      releases = releases.slice(lastBeforeGap);
      const kept = new Set(
        releases.flatMap(({ definition }) =>
          Object.entries(definition.fields).map(([key, options]) => meaningOf(key, options)),
        ),
      );
      for (const record of written.values())
        for (const key of record.keys())
          if (!kept.has(key) && !key.includes('"list"')) record.delete(key);
    }
  }
  expect(await site.count("things")).toBe(written.size);
}, 120_000);

it("keeps values in a table that has no room for another column", async () => {
  const site = await openSite(siteOf({ things: collection("records", { first: text }) }));
  const { id } = await site.create("things", { first: "a" });
  const late: Fields = {
    code: { kind: "text", optional },
    count: { kind: "number", min: 0, optional },
    until: { kind: "datetime", optional },
    tags: { kind: "select", many: true, options: ["x", "y"], optional },
    link: { kind: "privateLink", path: "/t/$token" },
  };
  const filler = Object.fromEntries(
    Array.from({ length: 100 }, (_, index) => [
      `filler${index}`,
      { kind: "text", optional } as const,
    ]),
  );
  await site.release(
    siteOf({
      things: collection(
        "records",
        { first: text, ...filler, ...late },
        {
          unique: [["code"]],
          capacity: [{ max: 2, per: ["until"] }],
          indexes: [["count"]],
        },
      ),
    }),
  );
  const time = { $date: "2027-01-01T00:00:00.000Z" };
  const values = { first: "b", code: "one", count: 4, until: time, tags: ["x"] };
  const made = await site.create("things", values);
  expect(made).toMatchObject({ ...values, filler99: null });
  await expect(site.create("things", { first: "c", code: "one" })).rejects.toMatchObject({
    code: "duplicate",
  });
  expect(
    await site.update("things", id, { count: { add: 3 }, until: time, tags: ["y"] }),
  ).toMatchObject({ first: "a", count: 3, tags: ["y"] });
  await expect(site.update("things", id, { count: { add: -4 } })).rejects.toMatchObject({
    code: "out_of_range",
  });
  await expect(site.create("things", { first: "d", until: time })).rejects.toMatchObject({
    code: "full",
  });
  const { items } = await site.list("things", {
    where: { count: { gte: 1 }, until: { lte: time } },
    orderBy: [["count", "asc"]],
    withPrivate: true,
  });
  expect(items.map(({ count }) => count)).toEqual([3, 4]);
  // The first record is older than its link.
  const { $link } = linkOf(items[0]?.link);
  expect(await site.get("things", { link: $link.token }, {}, signedInAs(null))).toMatchObject({
    id,
  });
  expect((await site.list("things", { where: { tags: { has: "y" } } })).items).toMatchObject([
    { id },
  ]);
});

it("keeps the values of renamed fields, while the release before goes on and after it comes back", async () => {
  const stays = (fields: Fields, [room, day, code]: readonly [string, string, string]) =>
    siteOf({
      rooms: collection("records", { name: text }),
      stays: collection("records", fields, {
        capacity: [{ max: 1, per: [room, day] }],
        unique: [[code]],
      }),
    });
  const site = await openSite(
    stays(
      {
        roomId: { kind: "reference", to: "rooms" },
        day: { kind: "date" },
        code: text,
        guests: { kind: "list", fields: { called: text } },
        meals: { kind: "blocks", optional, types: { dinner: { at: { kind: "time" } } } },
      },
      ["roomId", "day", "code"],
    ),
  );
  const { id: room } = await site.create("rooms", { name: "Attic" });
  const old = { roomId: room, code: "a", day: "2027-01-01", guests: [{ called: "Asha" }] };
  await site.create("stays", { ...old, meals: [{ type: "dinner", at: "18:30" }] });

  const next = await site.prepareRelease(
    stays(
      {
        placeId: { kind: "reference", to: "rooms", renamedFrom: "roomId" },
        night: { kind: "date", renamedFrom: "day" },
        reference: { ...text, renamedFrom: "code" },
        people: {
          kind: "list",
          renamedFrom: "guests",
          fields: { name: { ...text, renamedFrom: "called" } },
        },
        food: {
          kind: "blocks",
          optional,
          renamedFrom: "meals",
          types: { dinner: { from: { kind: "time", renamedFrom: "at" } } },
        },
      },
      ["placeId", "night", "reference"],
    ),
  );
  await site.create("stays", { ...old, code: "b", day: "2027-01-02" });
  await site.activate(next);

  const { items } = await site.list("stays", { orderBy: [["night", "asc"]] });
  expect(items).toMatchObject([
    {
      placeId: room,
      night: "2027-01-01",
      reference: "a",
      people: [{ name: "Asha" }],
      food: [{ type: "dinner", from: "18:30" }],
    },
    { night: "2027-01-02", reference: "b", food: [] },
  ]);
  const third = { placeId: room, night: "2027-01-03", reference: "c", people: [{ name: "Tom" }] };
  await expect(site.create("stays", { ...third, night: "2027-01-02" })).rejects.toMatchObject({
    code: "full",
  });
  await expect(site.create("stays", { ...third, reference: "b" })).rejects.toMatchObject({
    code: "duplicate",
  });
  await site.create("stays", third);
  await expect(site.delete("rooms", room)).rejects.toMatchObject({ code: "in_use" });

  site.clock.now += 1000;
  await site.activate(1);
  expect(await site.get("stays", { code: "c" })).toMatchObject({
    roomId: room,
    guests: [{ called: "Tom" }],
  });
});

it("reports conflicting fields and leaves the live collection writable", async () => {
  const guests = (fields: Fields): FieldDefinition => ({ kind: "list", optional, fields });
  const fields: Fields = { name: text, guests: guests({ name: text }) };
  const site = await openSite(siteOf({ parties: collection("records", fields) }));
  await site.create("parties", { name: "a", guests: [{ name: "Asha" }] });
  await site.create("parties", { name: "a", guests: [] });
  const refuse = async (next: CollectionDefinition, problem: RegExp) => {
    await expect(site.prepareRelease(siteOf({ parties: next }))).rejects.toMatchObject({
      code: "invalid",
      message: expect.stringMatching(problem),
    });
  };
  const age: FieldDefinition = { kind: "number" };
  await refuse(collection("records", { ...fields, age }), /parties\.age.*2 entries/u);
  await refuse(
    collection("records", { ...fields, guests: guests({ name: text, age }) }),
    /parties\.guests\.age.*1 entry/u,
  );
  await refuse(
    collection("records", { ...fields, guests: { kind: "list", fields: { name: text } } }),
    /parties\.guests .*1 entry/u,
  );
  await refuse(collection("records", fields, { unique: [["name"]] }), /parties.*name.*2 entries/u);
  await refuse(
    collection("records", { ...fields, hostId: { kind: "reference", to: "hosts" } }),
    /parties\.hostId.*hosts/u,
  );
  await site.create("parties", { name: "a" });
  expect(await site.count("parties", { where: { name: "a" } })).toBe(3);
  expect((await site.list("parties", { orderBy: [["createdAt", "asc"]] })).items[0]).toMatchObject({
    guests: [{ name: "Asha" }],
  });
});

it("counts what is missing in lists and blocks, and nothing in those that nobody filled in", async () => {
  const at: FieldDefinition = { kind: "datetime" };
  const steps: FieldDefinition = { kind: "list", optional, fields: { at } };
  const fields: Fields = {
    name: text,
    corrections: { kind: "list", optional, fields: { at, steps } },
    sections: { kind: "blocks", optional, types: { talk: { at, steps } } },
    body: { kind: "richText", optional, blocks: { talk: { at, steps } } },
  };
  const site = await openSite(siteOf({ stories: collection("records", fields) }));
  const time = { $date: "2027-01-01T00:00:00.000Z" };
  await site.create("stories", { name: "Without anything" });
  await site.create("stories", {
    name: "With empty lists inside",
    corrections: [{ at: time, steps: null }],
    sections: [{ type: "talk", at: time }],
    body: {
      $text: {
        document: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Block by block" }] },
            {
              type: "blockquote",
              content: [
                { type: "block", attrs: { id: "one", block: "talk", values: { at: time } } },
              ],
            },
          ],
        },
        plain: "",
      },
    },
  });
  const next = (by: FieldDefinition) =>
    site.prepareRelease(
      siteOf({
        stories: collection("records", {
          ...fields,
          corrections: { kind: "list", optional, fields: { at, steps, by } },
          body: { kind: "richText", optional, blocks: { talk: { at, steps, by } } },
        }),
      }),
    );
  await next({ kind: "text", optional });
  await expect(next(text)).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringMatching(
      /stories\.corrections\.by.*1 entry.*stories\.body\.talk\.by.*1 entry/su,
    ),
  });
});

it("counts the entries with values that the next release doesn't use, also in lists and drafts", async () => {
  const at: FieldDefinition = { kind: "time", optional };
  const guests = (fields: Fields): FieldDefinition => ({ kind: "list", optional, fields });
  const live = siteOf({
    stays: collection("records", {
      name: text,
      price: { kind: "number", optional },
      guests: guests({ name: text, at }),
    }),
    offers: collection("records", { name: text }),
    pages: collection("content", { title: text, lead: { kind: "text", optional } }),
  });
  const site = await openSite(live);
  await site.create("stays", { name: "a", price: 3, guests: [{ name: "Asha", at: "18:30" }] });
  await site.create("stays", { name: "b", price: 4, guests: [{ name: "Tom" }] });
  await site.create("stays", { name: "c" });
  const gone = await site.create("stays", { name: "d", price: 5 });
  await site.delete("stays", gone.id);
  await site.create("offers", { name: "a" });
  const draft = { collection: "pages", id: "one", language: "en", seo: null, revision: null };
  await site.staff("content.save_draft", { ...draft, values: { lead: "Never published" } });

  const leftBy = (collections: SiteDefinition["collections"]) =>
    site.during(dataModule.leavesBehind?.(live, siteOf(collections)) ?? Effect.succeed([]));
  expect(await leftBy(live.collections)).toEqual([]);
  const found = await leftBy({
    stays: collection("records", {
      name: text,
      price: { kind: "money", currency: "GBP", optional },
      guests: guests({ called: { ...text, renamedFrom: "name" } }),
    }),
    pages: collection("content", { title: text, intro: { kind: "text", optional } }),
  });
  expect(found.toSorted((one, other) => (one.place < other.place ? -1 : 1))).toEqual([
    { place: "offers", entries: 1, isInside: false },
    { place: "pages.lead", entries: 1, isInside: false },
    { place: "stays.guests.at", entries: 1, isInside: true },
    { place: "stays.price", entries: 2, isInside: false },
  ]);
});

it("keeps a release and its values for 30 days after visitors last saw it", async () => {
  const note: Fields = { note: { kind: "text", optional } };
  const site = await openSite(siteOf({ things: collection("records", { name: text, ...note }) }));
  await site.create("things", { name: "a", note: "Kept" });
  const cleanUp = () => site.runJob("data.tidy", {});

  // It was live for five months, and two others came within an hour.
  site.clock.now = Date.parse("2027-06-01T10:00:00Z");
  await site.release(siteOf({ things: collection("records", { name: text }) }));
  site.clock.now = Date.parse("2027-06-01T11:00:00Z");
  await site.release(
    siteOf({ things: collection("records", { name: text, label: note.note ?? text }) }),
  );
  site.clock.now = Date.parse("2027-06-30T03:20:00Z");
  await cleanUp();
  expect((await site.list("things", {}, { release: 1 })).items).toMatchObject([{ note: "Kept" }]);

  site.clock.now = Date.parse("2027-07-02T03:20:00Z");
  await cleanUp();
  await expect(site.list("things", {}, { release: 1 })).rejects.toMatchObject({
    code: "not_found",
  });
  expect((await site.list("things")).items).toMatchObject([{ name: "a", label: null }]);
});

it("checks a build again that visitors never got", async () => {
  const site = await openSite(siteOf({ parties: collection("records", { name: text }) }));
  const next = siteOf({ parties: collection("records", { name: text }, { unique: [["name"]] }) });
  await site.create("parties", { name: "a" });
  await site.prepareRelease(next);
  await site.create("parties", { name: "a" });
  await expect(site.prepareRelease(next)).rejects.toMatchObject({ code: "invalid" });
});

it("turns saved addresses into small letters when a text becomes an email, or names two that collide", async () => {
  const members = (format?: "email") =>
    siteOf({
      members: collection(
        "records",
        { email: { kind: "text", ...(format && { format }) } },
        { unique: [["email"]] },
      ),
    });
  const site = await openSite(members());
  const ann = await site.create("members", { email: "Ann@Example.com" });
  // A release that is only prepared leaves the live one what it saved.
  await site.prepareRelease(members("email"));
  expect(await site.get("members", { email: "Ann@Example.com" })).toMatchObject({ id: ann.id });
  await site.release(members("email"));
  expect(await site.get("members", { email: "ANN@example.com" })).toMatchObject({
    id: ann.id,
    email: "ann@example.com",
  });

  // As a plain text these were two members.
  await site.release(members());
  await site.create("members", { email: "ANN@example.com" });
  await expect(site.prepareRelease(members("email"))).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringContaining('"ANN@example.com" and "ann@example.com"'),
  });
});

it("checks a missing group as the live reader would, including defaults at every level", async () => {
  const site = await openSite(siteOf({ stays: collection("records", { name: text }) }));
  const requireTown = (town: FieldDefinition) =>
    site.release(
      siteOf({
        stays: collection("records", {
          name: text,
          details: {
            kind: "group",
            fields: {
              address: { kind: "group", fields: { town } },
              contact: { kind: "group", optional, fields: { phone: text } },
              guests: { kind: "list", optional, fields: { name: text } },
            },
          },
        }),
      }),
    );
  const late = () => site.create("stays", { name: "Seaside" }, { release: 1 });
  await requireTown(text);
  await expect(late()).rejects.toMatchObject({
    code: "invalid",
    problems: [{ path: "details.address.town" }],
  });
  await requireTown({ kind: "text", default: "Leeds" });
  const { id } = await late();
  expect(await site.get("stays", id)).toMatchObject({
    details: { address: { town: "Leeds" }, contact: null, guests: [] },
  });
});

it("uses live storage keys and defaults for each guest of an older booking", async () => {
  const bookings = (fields: Fields, optional: boolean) =>
    siteOf({ bookings: collection("records", { guests: { kind: "list", fields, optional } }) });
  const site = await openSite(
    bookings(
      {
        venue: { kind: "select", options: ["Hall", "Garden"] },
        seats: text,
      },
      true,
    ),
  );
  const live = (seats: FieldDefinition) =>
    bookings(
      {
        room: { kind: "select", renamedFrom: "venue", options: ["Garden"] },
        seats,
      },
      false,
    );
  await site.release(live({ kind: "number" }));
  const older = { release: 1 };
  await expect(site.create("bookings", { guests: [] }, older)).rejects.toMatchObject({
    code: "invalid",
    fields: ["guests"],
  });
  const guests = [{ id: "a", venue: "Garden", seats: "two" }];
  await expect(site.create("bookings", { guests }, older)).rejects.toMatchObject({
    code: "invalid",
    problems: [{ path: "guests.1.seats" }],
  });
  await site.release(live({ kind: "number", default: 0 }));
  const { id } = await site.create("bookings", { guests }, older);
  expect(await site.get("bookings", id)).toMatchObject({
    guests: [{ id: "a", room: "Garden", seats: 0 }],
  });
});

it("allows a retired choice on a saved guest but refuses it as a default for new guests", async () => {
  const bookings = (options: string[], venue: string) =>
    siteOf({
      bookings: collection("records", {
        guests: { kind: "list", fields: { venue: { kind: "select", options, default: venue } } },
      }),
    });
  const site = await openSite(bookings(["Hall", "Garden"], "Hall"));
  const { id } = await site.create("bookings", { guests: [{ venue: "Hall" }] });
  await expect(site.prepareRelease(bookings(["Garden"], "Hall"))).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringContaining("bookings.guests.venue"),
  });
  await site.release(bookings(["Garden"], "Garden"));
  expect(await site.get("bookings", id)).toMatchObject({ guests: [{ venue: "Hall" }] });
});

it("checks a formerly live requirement against new blanks inside the same guest list", async () => {
  const bookings = (optional: boolean) =>
    siteOf({
      bookings: collection("records", {
        guests: { kind: "list", fields: { name: { kind: "text", optional } } },
        venue: { kind: "select", options: ["Hall", "Garden"] },
      }),
    });
  const original = bookings(false);
  const site = await openSite(original);
  await site.release(bookings(true));
  const guests = [
    { id: "a", name: " " },
    { id: "b", name: "\t" },
  ];
  const { id } = await site.create("bookings", { guests, venue: "Hall" });
  await expect(site.prepareRelease(original)).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringMatching(/bookings\.guests\.name is required, but 1 entry/u),
  });
  await site.update("bookings", id, { guests: [{ id: "a", name: "Maya" }] });
  await site.release(original);
  expect(await site.get("bookings", id)).toMatchObject({ venue: "Hall" });
});

it("reports how many shops lack a new required field inside saved hours", async () => {
  const shops = (fields: Fields) =>
    siteOf({
      shops: collection("records", {
        name: text,
        hours: { kind: "group", fields: { opens: { kind: "time" }, ...fields } },
      }),
    });
  const site = await openSite(shops({}));
  const { id } = await site.create("shops", { name: "Leeds", hours: { opens: "09:00" } });
  await expect(site.prepareRelease(shops({ days: text }))).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringMatching(/\bshops\.hours\.days\b.*\b1 entry\b/u),
  });
  await site.release(shops({ days: { kind: "text", default: "Weekdays" } }));
  expect(await site.get("shops", id)).toMatchObject({
    hours: { opens: "09:00", days: "Weekdays" },
  });
});

it("checks children of a new required group even when nobody has saved the group", async () => {
  const site = await openSite(siteOf({ stays: collection("records", { name: text }) }));
  const { id } = await site.create("stays", { name: "Seaside" });
  const stays = (town: FieldDefinition) =>
    siteOf({
      stays: collection("records", { name: text, details: { kind: "group", fields: { town } } }),
    });
  await expect(site.prepareRelease(stays(text))).rejects.toThrow("stays.details.town is required");
  await site.release(stays({ kind: "text", default: "Leeds" }));
  expect(await site.get("stays", id)).toMatchObject({ details: { town: "Leeds" } });
});

it("checks the changed field even if an unrelated live requirement still needs repair", async () => {
  const stays = (town: FieldDefinition) =>
    siteOf({
      stays: collection("records", { name: text, town }),
    });
  const site = await openSite(stays({ kind: "text", optional: true }));
  const { id } = await site.create("stays", { name: "Port", town: "Leeds" });
  // An earlier Runtime could leave a live requirement blank after preparation.
  await site.rows('UPDATE records_stays SET "name:text" = ? WHERE id = ?', " ", id);
  await site.prepareRelease(stays(text));
  await site.update("stays", id, { town: "" });
  await expect(site.prepareRelease(stays(text))).rejects.toThrow("stays.town is required");
});

it("refuses a change of storage family that would strand a nested reference", async () => {
  const halls = (made: "records" | "content") =>
    siteOf({
      rooms: collection(made, { name: text }),
      bookings: collection("records", {
        groups: {
          kind: "list",
          fields: { roomId: { kind: "reference", to: "rooms", optional: true } },
        },
      }),
    });
  const site = await openSite(halls("records"));
  const room = await site.create("rooms", { name: "Garden" });
  const { id } = await site.create("bookings", { groups: [{ id: "a", roomId: room.id }] });
  await expect(site.prepareRelease(halls("content"))).rejects.toThrow("bookings.groups");
  await site.update("bookings", id, { groups: [{ id: "a", roomId: null }] });
  await site.release(halls("content"));
  expect(await site.get("bookings", id)).toMatchObject({ groups: [{ roomId: null }] });
});

it("checks a reintroduced reference after its former target was deleted", async () => {
  const rooms = collection("records", { name: text });
  const original = siteOf({
    rooms,
    stays: collection("records", {
      name: text,
      roomId: { kind: "reference", to: "rooms", optional: true },
    }),
  });
  const site = await openSite(original);
  const room = await site.create("rooms", { name: "Small" });
  const stay = await site.create("stays", { name: "Asha", roomId: room.id });
  await site.release(siteOf({ rooms, stays: collection("records", { name: text }) }));
  const candidate = await site.prepareRelease(original);
  await site.delete("rooms", room.id);
  await expect(site.activate(candidate)).rejects.toThrow("stays.roomId");
  await expect(site.prepareRelease(original)).rejects.toThrow("stays.roomId");
  await site.write(
    [{ change: "update", collection: "stays", id: stay.id, values: { roomId: null }, if: null }],
    { release: 1 },
  );
  await site.release(original);
  expect(await site.get("stays", stay.id)).toMatchObject({ roomId: null });
});
