import type { DataCollection, Filters } from "@repo/data-contract";
import type { Field } from "@repo/fields";
import type { JsonObject } from "@repo/protocol";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { open } from "../site.ts";

const patient = (values: JsonObject, id = crypto.randomUUID()) =>
  ({ type: "create", collection: "patients", id, values }) as const;

function patients(fields: Record<string, Field>, rest: Omit<DataCollection, "fields"> = {}) {
  return { patients: { fields, ...rest } };
}

const name = { type: "text", required: true } as const;

it("adds collections, optional fields and indexes without touching saved records", async () => {
  const before = await open(patients({ name }));
  await before.save(patient({ name: "Asha" }, "asha"));
  const after = await open({
    clinics: { fields: { town: { type: "text" } } },
    patients: {
      fields: {
        name,
        birthday: { type: "date" },
        clinic: { type: "reference", collection: "clinics" },
        visits: { type: "reference", collection: "clinics", many: true },
      },
      indexes: [["birthday"]],
      unique: [["name", "birthday"]],
    },
  });
  expect(await after.invoke("get", { collection: "patients", id: "asha" })).toMatchObject({
    name: "Asha",
    clinicId: null,
    visitsIds: [],
  });
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_schema WHERE name GLOB 'data_patients*' ORDER BY name",
  ).all<{ name: string }>();
  expect(results.map((row) => row.name)).toEqual([
    "data_patients",
    "data_patients:by_birthday",
    "data_patients:by_clinic_id",
    "data_patients:newest",
    "data_patients:one_per_name_birthday",
    "data_patients_visits",
    "data_patients_visits:by_target",
  ]);
});

it("lets a field or a collection have the name of an index", async () => {
  const day = { type: "date" } as const;
  const visits = { type: "reference", collection: "visits", many: true } as const;
  const collections = {
    visits: { fields: { day, newest: visits, byDay: visits }, indexes: [["day"]] },
    visitsByTarget: { fields: { day }, indexes: [["day"]] },
  } as const;
  const { save, invoke } = await open(collections);
  await save({ type: "create", collection: "visits", id: "first", values: { day: "2027-01-04" } });
  const values = { newest: ["first"], byDay: ["first"] };
  await save({ type: "create", collection: "visits", id: "second", values });
  expect(await invoke("get", { collection: "visits", id: "second" })).toMatchObject({
    newestIds: ["first"],
    byDayIds: ["first"],
  });
});

it("asks about a field that disappears with stored values, and keeps them after a rename", async () => {
  const phone = { type: "text" } as const;
  const before = await open(patients({ name, homePhone: phone }));
  await before.save(patient({ name: "Asha", homePhone: "020 7946 0100" }, "asha"));

  await expect(open(patients({ name, phone }))).rejects.toThrow(
    'patients.home_phone disappeared. Records with a value: 1. If you renamed the field, set key: "home_phone" on the new one. Otherwise keep it with internal: true',
  );
  const renamed = await open(patients({ name, phone: { ...phone, key: "homePhone" } }));
  expect(await renamed.invoke("get", { collection: "patients", id: "asha" })).toMatchObject({
    phone: "020 7946 0100",
  });

  const hidden = await open(patients({ name, homePhone: { ...phone, internal: true } }));
  expect(await hidden.invoke("get", { collection: "patients", id: "asha" })).toMatchObject({
    homePhone: "020 7946 0100",
  });
});

it("names the key that keeps a renamed reference to one record", async () => {
  const dentists = { fields: { name } };
  const dentist = { type: "reference", collection: "dentists" } as const;
  const before = await open({ dentists, ...patients({ name, dentist }) });
  await before.save(
    { type: "create", collection: "dentists", id: "mei", values: { name: "Mei" } },
    patient({ name: "Asha", dentist: "mei" }, "asha"),
  );
  const refused = open({ dentists, ...patients({ name, regular: dentist }) });
  await expect(refused).rejects.toThrow(
    'patients.dentist disappeared. Records with a value: 1. If you renamed the field, set key: "dentist"',
  );
  const regular = { ...dentist, key: "dentist" };
  const renamed = await open({ dentists, ...patients({ name, regular }) });
  expect(await renamed.invoke("get", { collection: "patients", id: "asha" })).toMatchObject({
    regularId: "mei",
  });
});

it("lets an earlier release hide newer fields and show them again later", async () => {
  const next = patients({ name, notes: { type: "text" } });
  await open(patients({ name }));
  const newer = await open(next);
  await newer.save(patient({ name: "Asha", notes: "Prefers mornings" }, "asha"));

  const rolledBack = await open(patients({ name }), { hides: true });
  await rolledBack.save({
    type: "update",
    collection: "patients",
    id: "asha",
    changes: { name: "Asha Rao" },
  });
  const restored = await open(next);
  expect(await restored.invoke("get", { collection: "patients", id: "asha" })).toMatchObject({
    name: "Asha Rao",
    notes: "Prefers mornings",
  });
});

it("refuses a required field until every record has a value", async () => {
  const before = await open(patients({ name }));
  await before.save(patient({ name: "Asha" }, "asha"));
  const phone = { type: "text", required: true } as const;
  await expect(open(patients({ name, phone }))).rejects.toThrow(
    "patients.phone is required. Records without a value: 1. Release it without required, fill in those records, then make it required.",
  );

  const optional = await open(patients({ name, phone: { type: "text" } }));
  await expect(open(patients({ name, phone }))).rejects.toThrow("patients.phone is required");
  await optional.save({
    type: "update",
    collection: "patients",
    id: "asha",
    changes: { phone: "020 7946 0100" },
  });
  await open(patients({ name, phone }));
});

it("gives records without a value the default of a required field", async () => {
  const status = { type: "select", options: ["active", "o'clock"], required: true } as const;
  const kept = { type: "boolean", required: true, default: true } as const;
  const get = (site: Awaited<ReturnType<typeof open>>, id: string) =>
    site.invoke("get", { collection: "patients", id });
  const older = await open(patients({ name }));
  await older.save(patient({ name: "Asha" }, "asha"));
  const next = patients({ name, status: { ...status, default: "o'clock" }, kept });
  const newer = await open(next);
  // The release that is still live does not know the field yet.
  await older.save(patient({ name: "Ben" }, "ben"));
  for (const id of ["asha", "ben"])
    expect(await get(newer, id)).toMatchObject({ status: "o'clock", kept: true });

  await newer.settle();
  const optional = await open(patients({ name, status, kept, plan: { type: "text" } }));
  await optional.save(patient({ name: "Chloe", status: "active", kept: false }, "chloe"));
  const plan = { type: "text", required: true, default: "basic" } as const;
  const filled = await open(patients({ name, status, kept, plan }));
  expect(await get(filled, "chloe")).toMatchObject({
    status: "active",
    kept: false,
    plan: "basic",
  });
});

it("treats a value that an older release left out as the default of the live one", async () => {
  const status = (options: [string, ...string[]], preset: string) =>
    ({ type: "select", options, required: true, default: preset }) as const;
  const both = status(["booked", "requested"], "booked");
  const older = patients({ name });
  await open(older);
  await open(patients({ name, status: both }));
  await open(patients({ name, status: { ...both, default: "requested" } }));
  const rolledBack = await open(older, { hides: true });
  await rolledBack.save(patient({ name: "Asha" }, "asha"));
  const next = await open(patients({ name, status: status(["requested", "done"], "requested") }));
  const get = { collection: "patients", id: "asha" };
  expect(await next.invoke("get", get)).toMatchObject({ status: "requested" });
});

it("covers a record that the old release saves just before the switch", async () => {
  const status = { type: "select", options: ["booked", "cancelled"] } as const;
  const minutes = { type: "integer", required: true, default: 30 } as const;
  const older = await open(patients({ name, status }));
  const required = { ...status, required: true, default: "booked" } as const;
  const when = { status: { booked: true, cancelled: false } };
  const unique = [{ fields: ["name"], when }];
  const live = await open(patients({ name, status: required, minutes }, { unique }));
  await older.save(patient({ name: "Asha" }, "asha"));

  const duplicate = { status: "duplicate", fields: ["name"] };
  expect(await live.commit(patient({ name: "Asha" }))).toMatchObject(duplicate);
  expect(await older.commit(patient({ name: "Asha" }))).toMatchObject(duplicate);
  const find = (where: Filters) => live.invoke<number>("count", { collection: "patients", where });
  expect(await find({ status: "booked", minutes: { gte: 30 } })).toBe(1);
  expect(await find({ status: { in: ["cancelled"] } })).toBe(0);
  expect(await find({ status: null })).toBe(0);
  expect(await find({ status: { empty: true } })).toBe(0);
  const longer = {
    type: "update",
    collection: "patients",
    id: "asha",
    by: { minutes: 15 },
  } as const;
  expect(await live.save({ ...longer, if: { status: "booked" } })).toMatchObject({
    status: "booked",
    minutes: 45,
  });

  // A later default is for new records. This one has been read as booked.
  await live.settle();
  const later = { ...required, default: "cancelled" } as const;
  const after = await open(patients({ name, status: later, minutes }, { unique }));
  const get = { collection: "patients", id: "asha" };
  expect(await after.invoke("get", get)).toMatchObject({ status: "booked" });
});

it("protects a field with a default in a plain unique rule during a switch", async () => {
  const at = { type: "text", required: true } as const;
  const room = { type: "text", required: true, default: "Room 'one'" } as const;
  const older = await open(patients({ name, at }));
  const live = await open(patients({ name, at, room }, { unique: [["at", "room"]] }));
  await older.save(patient({ name: "Asha", at: "nine" }));
  const taken = { status: "duplicate", collection: "patients", fields: ["at", "room"] };
  expect(await live.commit(patient({ name: "Ben", at: "nine" }))).toEqual(taken);
  expect(await older.commit(patient({ name: "Ben", at: "nine" }))).toMatchObject({
    status: "duplicate",
  });
  await live.save(patient({ name: "Ben", at: "nine", room: "two" }));

  // Another default means another index, once the stored records have been checked.
  await live.settle();
  const two = { ...room, default: "two" };
  const next = await open(patients({ name, at, room: two }, { unique: [["at", "room"]] }));
  expect(await next.commit(patient({ name: "Chloe", at: "nine" }))).toEqual(taken);
  await next.save(patient({ name: "Chloe", at: "ten" }));
});

it("keeps apart two rules whose conditions differ only in capital letters", async () => {
  const plan = { type: "text", required: true } as const;
  const rule = (value: string) => ({ fields: ["name"], when: { plan: value } });
  const site = await open(patients({ name, plan }, { unique: [rule("Gold"), rule("gold")] }));
  await site.save(patient({ name: "Asha", plan: "Gold" }), patient({ name: "Asha", plan: "gold" }));
  expect(await site.commit(patient({ name: "Asha", plan: "Gold" }))).toMatchObject({
    status: "duplicate",
  });
});

it("refuses a default that would break a unique rule", async () => {
  const at = { type: "text" } as const;
  const room = { type: "text", required: true, default: "one" } as const;
  const before = await open(patients({ name, at }));
  await before.save(patient({ name: "Asha", at: "nine" }), patient({ name: "Ben", at: "nine" }));
  await expect(open(patients({ name, at, room }, { unique: [["at", "room"]] }))).rejects.toThrow(
    "patients allows one record per at and room. Combinations stored more than once: 1.",
  );
});

it("counts a value that a write would refuse as missing", async () => {
  const text = { type: "text" } as const;
  const optional = {
    phone: text,
    days: { type: "list", of: { type: "date" } },
    visits: { type: "reference", collection: "clinics", many: true },
  } satisfies Record<string, Field>;
  const clinics = { fields: { town: text } };
  const site = (fields: Record<string, Field>) => ({ clinics, ...patients({ name, ...fields }) });
  const before = await open(site(optional));
  await before.save({ type: "create", collection: "clinics", id: "leith", values: {} });
  const complete = { name: "Asha", phone: "0100", days: ["2027-01-04"], visits: ["leith"] };
  await before.save(patient(complete));
  await before.save(patient({ name: "Ben", phone: " ", days: [], visits: [] }, "ben"));
  await before.save(patient({ name: "Chloe" }, "chloe"));
  for (const [field, definition] of Object.entries(optional))
    await expect(
      open(site({ ...optional, [field]: { ...definition, required: true } })),
    ).rejects.toThrow(`patients.${field} is required. Records without a value: 2.`);

  await before.save({ type: "delete", collection: "patients", id: "ben" });
  await before.save({ type: "delete", collection: "patients", id: "chloe" });
  await open(
    site({
      phone: { ...optional.phone, required: true },
      days: { ...optional.days, required: true },
      visits: { ...optional.visits, required: true },
    }),
  );
});

it("refuses to return to a release whose required values an earlier one left out", async () => {
  const phone = { type: "text", required: true } as const;
  const contact = (extra: Record<string, Field>) =>
    ({ type: "group", fields: { email: { type: "text" }, ...extra } }) as const;
  const newer = patients({ name, phone, contact: contact({ postcode: phone }) });
  const older = patients({ name, contact: contact({}) });
  await open(older);
  await open(newer);
  const rolledBack = await open(older, { hides: true });
  const asha = patient({ name: "Asha", contact: { email: "asha@example.com" } }, "asha");
  await rolledBack.save(asha);
  await expect(open(newer, { hides: true })).rejects.toThrow(
    "patients.phone is required. Records without a value: 1.",
  );
  const optional = patients({ name, contact: contact({ postcode: phone }) });
  await expect(open(optional, { hides: true })).rejects.toThrow(
    "patients.contact no longer accepts every stored value. Records affected: 1.",
  );
});

it("changes what a field means only while its stored values still fit", async () => {
  const select = (options: [string, ...string[]]) => ({ type: "select", options }) as const;
  const before = await open(patients({ name, plan: { type: "text" } }));
  await before.save(patient({ name: "Asha", plan: "gold" }), patient({ name: "Ben" }));

  await open(patients({ name, plan: select(["gold", "silver"]) }));
  await open(patients({ name, plan: select(["bronze", "gold", "silver"]) }));
  await expect(open(patients({ name, plan: select(["silver"]) }))).rejects.toThrow(
    'patients.plan no longer accepts every stored value. Records affected: 1. Options still in use: "gold".',
  );
  await expect(open(patients({ name, plan: { type: "integer" } }))).rejects.toThrow(
    "patients.plan already stores select values and cannot hold integer values",
  );
  await open(patients({ name, plan: { type: "text" } }));
});

it.each([
  { many: true, stored: "references" },
  { many: false, stored: "a reference" },
])("refuses to point a stored field at another collection: %o", async ({ many, stored }) => {
  const others = { dentists: { fields: { name } }, clinics: { fields: { name } } };
  const site = (collection: string) => ({
    ...others,
    ...patients({ name, seen: { type: "reference", collection, many } }),
  });
  await open(site("dentists"));
  await expect(open(site("clinics"))).rejects.toThrow(
    `patients.seen already stores ${stored} to dentists and cannot hold ${stored} to clinics. Give the new field its own key, such as key: "seen2", or restore the old definition.`,
  );
});

it("adds a unique rule only when saved records already follow it, and drops a removed one", async () => {
  const before = await open(patients({ name }));
  await before.save(patient({ name: "Asha" }, "one"), patient({ name: "Asha" }, "two"));
  const strict = patients({ name }, { unique: [["name"]] });
  await expect(open(strict)).rejects.toThrow("patients allows one record per name");

  await before.save({ type: "delete", collection: "patients", id: "two" });
  const unique = await open(strict);
  expect(await unique.commit(patient({ name: "Asha" }))).toMatchObject({ status: "duplicate" });
  const relaxed = await open(patients({ name }));
  await relaxed.save(patient({ name: "Asha" }));
});

it("rebuilds a unique rule when its condition changes", async () => {
  const plan = {
    type: "select",
    options: ["basic", "gold", "left"],
    required: true,
    default: "basic",
  } as const;
  const rule = (...counted: string[]) => {
    const [basic, gold, left] = plan.options.map((option) => counted.includes(option));
    const when = { plan: { basic: !!basic, gold: !!gold, left: !!left } };
    return patients({ name, plan }, { unique: [{ fields: ["name"], when }] });
  };
  const gold = await open(rule("gold"));
  await gold.save(patient({ name: "Asha" }), patient({ name: "Asha" }));
  await expect(open(rule("gold", "basic"))).rejects.toThrow(
    "patients allows one record per name when plan is basic or gold. Combinations stored more than once: 1.",
  );
  const left = await open(rule("left", "gold"));
  await left.save(patient({ name: "Ben", plan: "left" }));
  expect(await left.commit(patient({ name: "Ben", plan: "gold" }))).toMatchObject({
    status: "duplicate",
  });
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_schema WHERE name GLOB 'data_patients:one_per*'",
  ).all();
  expect(results).toEqual([{ name: "data_patients:one_per_name_when_plan?basic=gold,left" }]);
});

it("checks a new condition against the defaults that records are about to get", async () => {
  const before = await open(patients({ name }));
  await before.save(patient({ name: "Asha" }), patient({ name: "Asha" }));
  const plan = { type: "text", required: true, default: "basic" } as const;
  const rule = (when: string) =>
    patients({ name, plan }, { unique: [{ fields: ["name"], when: { plan: when } }] });
  await expect(open(rule("basic"))).rejects.toThrow("when plan is basic");
  await open(rule("gold"));
});

it.each([
  [{ colour: "red" }, "patients.colour"],
  [{ clinic: "one" }, "patients.clinic"],
  [{ plan: "gold" }, 'patients.plan has the options "basic", "gold"'],
  [{ plan: { gold: true } }, 'Say whether patients.plan counts when it is "basic"'],
  [{ plan: { basic: false, gold: false } }, "patients.plan"],
  [{ left: false }, "Make patients.left required"],
])("refuses a condition that cannot work: %o", async (when, path) => {
  const fields = {
    name,
    plan: { type: "select", options: ["basic", "gold"], required: true },
    left: { type: "boolean" },
    clinic: { type: "reference", collection: "patients" },
  } as const;
  await expect(open(patients(fields, { unique: [{ fields: ["name"], when }] }))).rejects.toThrow(
    path,
  );
});

it("refuses two rules that the database would store under one name", async () => {
  const text = { type: "text" } as const;
  const fields = { a: text, b: text, aB: text };
  await expect(open(patients(fields, { unique: [["a", "b"], ["aB"]] }))).rejects.toThrow(
    "patients has two rules with the same stored name, one for a and b and one for aB.",
  );
  await open(patients({ ...fields, a: { ...text, unique: true } }, { unique: [["a"]] }));
});

it("refuses to drop a collection that holds records", async () => {
  const before = await open({
    ...patients({ name }),
    visits: { fields: { day: { type: "date" } } },
  });
  await before.save(patient({ name: "Asha" }));
  await expect(open({ visits: { fields: { day: { type: "date" } } } })).rejects.toThrow(
    "The collection patients disappeared",
  );
  await open(patients({ name }));
});

it.each([0, 1])(
  "refuses a collection whose new name shares a table, with %i records",
  async (saved) => {
    const before = await open({ Patients: { fields: { name } } });
    if (saved) await before.save({ ...patient({ name: "Asha" }), collection: "Patients" });
    for (const hides of [true, false])
      await expect(open(patients({ name }), { hides })).rejects.toThrow(
        "The collection patients would use the table of the earlier collection Patients.",
      );
  },
);

it("explains a definition that cannot work before changing the database", async () => {
  await expect(open(patients({ createdAt: { type: "date" } }))).rejects.toThrow(
    "Rename patients.createdAt",
  );
  await expect(open(patients({ photo: { type: "media" } }))).rejects.toThrow(
    "patients.photo needs publishing: true",
  );
  await expect(
    open(patients({ clinic: { type: "reference", collection: "clinics" } })),
  ).rejects.toThrow("Unknown collection clinics at patients.clinic");
  await expect(
    open(patients({ homePhone: { type: "text" }, home_phone: { type: "text" } })),
  ).rejects.toThrow('would both be stored as "home_phone"');
  await expect(open(patients({ name }, { unique: [["phone"]] }))).rejects.toThrow("patients.phone");
  expect(
    await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE name='data_patients'").first(),
  ).toBeNull();
});
