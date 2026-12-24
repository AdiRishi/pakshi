import type { DataCollection, RecordPage } from "@repo/data-contract";
import type { Field } from "@repo/fields";
import type { JsonObject } from "@repo/protocol";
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
});

it("asks about a field that disappears with stored values, and keeps them after a rename", async () => {
  const phone = { type: "text" } as const;
  const before = await open(patients({ name, homePhone: phone }));
  await before.save(patient({ name: "Asha", homePhone: "020 7946 0100" }, "asha"));

  await expect(open(patients({ name, phone }))).rejects.toThrow(
    'patients.home_phone disappeared. Records with a value: 1. If you renamed the field, set key: "home_phone" on the new one. Otherwise clear those values first, or keep it with internal: true',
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
    "patients.phone is required. Records without a value: 1.",
  );
  const optional = await open(patients({ name, phone: { type: "text" } }));
  await optional.save({
    type: "update",
    collection: "patients",
    id: "asha",
    changes: { phone: "020 7946 0100" },
  });
  await open(patients({ name, phone }));
});

it("gives a default to records without a value, also those the old release still saves", async () => {
  const older = await open(patients({ name }));
  await older.save(patient({ name: "Asha" }, "asha"));
  const plan = { type: "text", required: true, default: "basic" } as const;
  const newer = await open(patients({ name, plan }));
  await older.save(patient({ name: "Ben" }, "ben"));
  await newer.save(patient({ name: "Chloe", plan: "gold" }, "chloe"));
  const plans = async () => {
    const { items } = await newer.invoke<RecordPage>("list", { collection: "patients" });
    return Object.fromEntries(items.map((record) => [record.id, record["plan"]]));
  };
  const expected = { asha: "basic", ben: "basic", chloe: "gold" };
  expect(await plans()).toEqual(expected);
  await newer.settle();
  expect(await plans()).toEqual(expected);
});

it("keeps a unique rule on a field with a default while the release switches", async () => {
  const at = { type: "text", required: true } as const;
  const room = { type: "text", required: true, default: "one" } as const;
  const older = await open(patients({ name, at }));
  const live = await open(patients({ name, at, room }, { unique: [["at", "room"]] }));
  await older.save(patient({ name: "Asha", at: "nine" }));
  const taken = { status: "duplicate" };
  expect(await live.commit(patient({ name: "Ben", at: "nine" }))).toMatchObject(taken);
  expect(await older.commit(patient({ name: "Ben", at: "nine" }))).toMatchObject(taken);
  await live.save(patient({ name: "Ben", at: "nine", room: "two" }));
});

it("changes what a field means only while its stored values still fit", async () => {
  const select = (...options: [string, ...string[]]) => ({ type: "select", options }) as const;
  const before = await open(patients({ name, plan: { type: "text" } }));
  await before.save(patient({ name: "Asha", plan: "gold" }));
  await open(patients({ name, plan: select("gold", "silver") }));
  await expect(open(patients({ name, plan: select("silver") }))).rejects.toThrow(
    "patients.plan no longer accepts every stored value. Records affected: 1.",
  );
  await expect(open(patients({ name, plan: { type: "integer" } }))).rejects.toThrow(
    "patients.plan already stores select values and cannot hold integer values",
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

it("refuses a limit that stored records break, until they have changed", async () => {
  const before = await open(patients({ name }));
  await before.save(patient({ name: "Asha Rao" }, "asha"));
  const short = patients({ name: { ...name, maxLength: 5 } });
  await expect(open(short)).rejects.toThrow(
    "patients.name no longer accepts every stored value. Records affected: 1.",
  );
  await before.save({
    type: "update",
    collection: "patients",
    id: "asha",
    changes: { name: "Asha" },
  });
  const after = await open(short);
  expect(await after.commit(patient({ name: "Benjamin" }))).toMatchObject({
    errors: { name: "maxLength" },
  });
});
