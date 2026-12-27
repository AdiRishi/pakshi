import type {
  CollectionDefinition,
  FieldDefinition,
  Fields,
  SiteDefinition,
} from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { saveDraft } from "../../src/index.ts";
import { dataModule } from "../../src/runtime.ts";
import { dropUnused } from "../../src/schema/drop-unused.ts";
import { randomFrom } from "../random.ts";
import { collection, openSite, siteOf, text } from "../site.ts";

afterEach(() => vi.useRealTimers());

const random = randomFrom(20_270_101);
const optional = true;
/** A value for each kind of field, in the form in which the site sends and gets it. */
const kinds: { readonly field: FieldDefinition; readonly value: () => Json }[] = [
  { field: { kind: "text" }, value: () => random.pick(["one", "two", "three"]) },
  { field: { kind: "select", options: ["one", "two"] }, value: () => random.pick(["one", "two"]) },
  { field: { kind: "number" }, value: () => random.below(5) },
  {
    field: { kind: "money", currency: "GBP" },
    value: () => ({ $money: [random.below(5), "GBP"] }),
  },
  {
    field: { kind: "money", currency: "INR" },
    value: () => ({ $money: [random.below(5), "INR"] }),
  },
  { field: { kind: "boolean" }, value: () => random.chance(0.5) },
  { field: { kind: "date" }, value: () => `2027-01-0${1 + random.below(5)}` },
  {
    field: { kind: "datetime" },
    value: () => ({ $date: `2027-01-0${1 + random.below(5)}T00:00:00.000Z` }),
  },
  { field: { kind: "time" }, value: () => `1${random.below(5)}:30` },
  {
    field: { kind: "select", many: true, options: ["a", "b"] },
    value: () => random.pick([["a"], ["a", "b"], []]),
  },
  {
    field: { kind: "list", fields: { size: { kind: "number" } } },
    value: () => [{ id: "x", size: random.below(5) }],
  },
];
const valueFor = (field: FieldDefinition) => {
  const same = (one: FieldDefinition) =>
    one.kind === field.kind &&
    (one.kind !== "money" || meaningOf("", one) === meaningOf("", field)) &&
    (one.kind !== "select" || field.kind !== "select" || one.many === field.many);
  const kind = kinds.find((one) => same(one.field));
  if (!kind) throw new Error(`There is no value for ${field.kind}.`);
  return kind.value();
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

/** Does what the refusal says. */
function fix(definition: CollectionDefinition, message: string): CollectionDefinition {
  const { unique: _, ...rest } = definition;
  if (message.includes("can't have unique")) return { ...definition, unique: [] };
  const broken = /things\.(\w+)(?:\.\w+)? is required/u.exec(message)?.[1] ?? "";
  const field = rest.fields[broken];
  if (!field || field.kind === "boolean" || field.kind === "slug" || field.kind === "privateLink")
    throw new Error(message);
  expect(message).toMatch(/optional: true/u);
  return { ...definition, fields: { ...definition.fields, [broken]: { ...field, optional } } };
}

it("survives hundreds of edits with two releases at once, and loses nothing", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  let live = collection("records", { fieldA: text });
  const site = await openSite(siteOf({ things: live }));
  const written: Written = new Map();
  let releases = [{ number: 1, definition: live }];
  let refusals = 0;

  const write = async (definition: CollectionDefinition, release: number) => {
    const given = Object.entries(definition.fields).filter(
      ([, field]) => emptyOf(field) === null || random.chance(0.6),
    );
    const values = Object.fromEntries(given.map(([name, field]) => [name, valueFor(field)]));
    const old = random.chance(0.5) ? random.pick([...written.keys(), ""]) : "";
    const id = old || crypto.randomUUID();
    const change = { collection: "things", id, values };
    const isIn = await site
      .write([old ? { ...change, change: "update", if: null } : { ...change, change: "create" }], {
        release,
      })
      .then(
        () => true,
        (error: Error) => {
          if (error instanceof Refusal && error.code === "duplicate") return false;
          throw error;
        },
      );
    if (!isIn) return;
    const record = written.get(id) ?? new Map<string, Json>();
    for (const [name, field] of Object.entries(definition.fields)) {
      const value = values[name] ?? (old ? undefined : emptyOf(field));
      if (value !== undefined) record.set(meaningOf(name, field), value);
    }
    written.set(id, record);
  };
  const compare = async (definition: CollectionDefinition, release: number) => {
    const { items } = await site.list("things", {}, { release });
    const found = new Map(items.map((item) => [item.id, item]));
    expect(found.size).toBe(written.size);
    for (const [id, record] of written)
      expect(found.get(id)).toMatchObject(expected(definition.fields, record));
  };

  for (let step = 0; step < 300; step += 1) {
    let next = edit(
      live,
      releases.map(({ definition }) => definition),
    );
    let number: number | undefined;
    while (number === undefined)
      try {
        number = await site.prepareRelease(siteOf({ things: next }));
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        refusals += 1;
        next = fix(next, error.message);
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
    const wanted = canEqual ? valueFor(field) : null;
    const { items } = await site.list(
      "things",
      { where: canEqual ? { [name]: wanted } : {} },
      { release: number },
    );
    const same = [...written].filter(
      ([, record]) => !canEqual || expected({ [name]: field }, record)[name] === wanted,
    );
    expect(new Set(items.map(({ id }) => id))).toEqual(new Set(same.map(([id]) => id)));
    const conflict = next.unique?.some((rule) => {
      const keys = [...written.values()].flatMap((record) => {
        const row = expected(next.fields, record);
        const key = rule.map((field) => row[field]);
        return key.includes(null) ? [] : [JSON.stringify(key)];
      });
      return new Set(keys).size < keys.length;
    });
    const refusal = await site.activate(number).catch((error: Error) => {
      if (error instanceof Refusal) return error.code;
      throw error;
    });
    expect(refusal).toBe(conflict ? "invalid" : undefined);
    if (conflict) {
      next = { ...next, unique: [] };
      number = await site.prepareRelease(siteOf({ things: next }));
      releases.push({ number, definition: next });
      await site.activate(number);
    }
    live = next;
    if (written.size > 25) {
      const id = random.pick([...written.keys()]);
      await site.delete("things", id).catch(() => undefined);
      written.delete(id);
    }

    if (step % 150 === 149) {
      // A month later nobody goes back that far any more.
      releases = releases.slice(-10);
      await site.rows(`DELETE FROM pakshi_releases WHERE number < ${releases[0]?.number}`);
      vi.setSystemTime(Date.now() + 40 * 86_400_000);
      await site.during(dropUnused(), { release: number });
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
  expect(refusals).toBeGreaterThan(10);
  const columns = await site.rows("SELECT name FROM pragma_table_info('records_things')");
  expect(columns.length).toBeLessThan(50);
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
  const [link] = items.map((item) => item.link);
  expect(link).toEqual({
    $link: { token: expect.any(String), url: expect.stringMatching(/^\/t\/\w{40}$/u) },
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

  await site.activate(1);
  expect(await site.get("stays", { code: "c" })).toMatchObject({
    roomId: room,
    guests: [{ called: "Tom" }],
  });
});

it("says what to do before anything changes", async () => {
  const guests = (fields: Fields): FieldDefinition => ({ kind: "list", optional, fields });
  const fields: Fields = { name: text, guests: guests({ name: text }) };
  const site = await openSite(siteOf({ parties: collection("records", fields) }));
  await site.create("parties", { name: "a", guests: [{ name: "Asha" }] });
  await site.create("parties", { name: "a", guests: [] });
  const before = await site.rows("SELECT name, sql FROM sqlite_schema ORDER BY name");
  const refusalOf = (next: CollectionDefinition) =>
    site.prepareRelease(siteOf({ parties: next })).then(
      () => "It was accepted.",
      (error: Error) => error.message,
    );
  const age: FieldDefinition = { kind: "number" };
  expect(await refusalOf(collection("records", { ...fields, age }))).toBe(
    "parties.age is required, but 2 entries of parties have no value for it. Give it a default, or make it optional: true.",
  );
  const older: Fields = { ...fields, guests: guests({ name: text, age }) };
  expect(await refusalOf(collection("records", older))).toMatch(
    /^parties\.guests\.age is required, but 1 entry of parties has no value/u,
  );
  const needed: Fields = { ...fields, guests: { kind: "list", fields: { name: text } } };
  expect(await refusalOf(collection("records", needed))).toBe(
    "parties.guests is required, but 1 entry of parties has no value for it. Make it optional: true, at least until everything has one.",
  );
  expect(await refusalOf(collection("records", fields, { unique: [["name"]] }))).toMatch(
    /^parties can't have unique: \["name"\], because 2 entries share/u,
  );
  expect(
    await refusalOf(
      collection("records", { ...fields, hostId: { kind: "reference", to: "hosts" } }),
    ),
  ).toMatch(/^parties\.hostId points at "hosts", but there is no collection/u);
  expect(await site.rows("SELECT name, sql FROM sqlite_schema ORDER BY name")).toEqual(before);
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
  await expect(next(text)).rejects.toThrow(
    [
      "stories.corrections.by is required, but 1 entry of stories has no value for it. Give it a default, or make it optional: true.",
      "stories.body.talk.by is required, but 1 entry of stories has no value for it.",
    ].join("\n"),
  );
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
  const draft = { collection: "pages", id: "one", language: null, seo: {}, revision: null };
  await site.during(saveDraft({ ...draft, values: { lead: "Never published" } }));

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
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const note: Fields = { note: { kind: "text", optional } };
  const site = await openSite(siteOf({ things: collection("records", { name: text, ...note }) }));
  await site.create("things", { name: "a", note: "Kept" });
  const cleanUp = () => site.runJob("data.tidy", {});

  // It was live for five months, and two others came within an hour.
  vi.setSystemTime(new Date("2027-06-01T10:00:00Z"));
  await site.release(siteOf({ things: collection("records", { name: text }) }));
  vi.setSystemTime(new Date("2027-06-01T11:00:00Z"));
  await site.release(
    siteOf({ things: collection("records", { name: text, label: note.note ?? text }) }),
  );
  vi.setSystemTime(new Date("2027-06-30T03:20:00Z"));
  await cleanUp();
  expect((await site.list("things", {}, { release: 1 })).items).toMatchObject([{ note: "Kept" }]);

  vi.setSystemTime(new Date("2027-07-02T03:20:00Z"));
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
  await expect(site.prepareRelease(next)).rejects.toThrow("can't have unique");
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
