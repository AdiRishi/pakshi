import type { Filters, RecordPage } from "@repo/data-contract";
import { expect, it } from "vitest";

import { open, type Collections } from "../site.ts";

const clinic = {
  dentists: { fields: { name: { type: "text", required: true } } },
  treatments: { fields: { name: { type: "text", required: true } } },
  appointments: {
    fields: {
      patient: { type: "text", required: true },
      dentist: { type: "reference", collection: "dentists", required: true },
      treatments: { type: "reference", collection: "treatments", many: true },
      startsAt: { type: "datetime", required: true },
      status: { type: "select", options: ["booked", "cancelled"], required: true },
      reminders: { type: "integer" },
      paid: { type: "boolean" },
      notes: { type: "group", fields: { allergies: { type: "text" } } },
      days: { type: "list", of: { type: "date" } },
      price: { type: "money", currency: "GBP" },
    },
    indexes: [["dentist", "startsAt"]],
    unique: [["dentist", "startsAt"]],
  },
} satisfies Collections;

const marlow = {
  type: "create",
  collection: "dentists",
  id: "marlow",
  values: { name: "Dr Marlow" },
} as const;
const chen = {
  type: "create",
  collection: "dentists",
  id: "chen",
  values: { name: "Dr Chen" },
} as const;

function appointment(id: string, values: Record<string, string | number | boolean | null> = {}) {
  return {
    type: "create",
    collection: "appointments",
    id,
    values: {
      patient: "Asha",
      dentist: "marlow",
      startsAt: "2027-01-04T09:00:00.000Z",
      status: "booked",
      ...values,
    },
  } as const;
}

it("stores and returns every kind of field", async () => {
  const { save, invoke } = await open(clinic);
  const treatments = ["polish", "whiten"].map(
    (id) => ({ type: "create", collection: "treatments", id, values: { name: id } }) as const,
  );
  await save(marlow, ...treatments);
  const values = {
    patient: "Asha",
    startsAt: "2027-01-04T09:00:00.000Z",
    status: "booked",
    reminders: 0,
    paid: false,
    notes: { allergies: "Latex" },
    days: ["2027-01-04", "2027-01-11"],
    price: 4550,
  };
  const saved = await save({
    type: "create",
    collection: "appointments",
    id: "one",
    values: { ...values, dentist: "marlow", treatments: ["whiten", "polish"] },
  });

  expect(saved).toEqual({
    ...values,
    id: "one",
    version: expect.any(String),
    createdAt: expect.stringMatching(/^\d{4}-.*Z$/u),
    updatedAt: saved?.createdAt,
    dentistId: "marlow",
    treatmentsIds: ["whiten", "polish"],
  });
  expect(await invoke("get", { collection: "appointments", id: "one" })).toEqual(saved);
});

it("names each field that stops a write and saves nothing", async () => {
  const { commit, invoke } = await open(clinic);
  const values = { patient: " ", startsAt: "tomorrow", dentist: "marlow", colour: "blue" };
  expect(await commit({ type: "create", collection: "appointments", id: "one", values })).toEqual({
    status: "invalid",
    operation: 0,
    errors: { patient: "required", startsAt: "invalid", status: "required", colour: "invalid" },
  });
  expect(await commit(appointment("one", { dentist: "nobody" }))).toMatchObject({
    errors: { dentist: "reference" },
  });
  expect(await invoke("count", { collection: "appointments" })).toBe(0);
});

it("frees a time when its appointment is cancelled, and guards it when one returns", async () => {
  const when = { status: { booked: true, cancelled: false } };
  const { save, commit } = await open({
    ...clinic,
    appointments: { ...clinic.appointments, unique: [{ fields: ["dentist", "startsAt"], when }] },
  });
  await save(marlow);
  await save(appointment("one"));
  const taken = {
    status: "duplicate",
    collection: "appointments",
    fields: ["dentist", "startsAt"],
  };
  expect(await commit(appointment("two"))).toEqual(taken);

  const change = (status: string) =>
    ({ type: "update", collection: "appointments", id: "one", changes: { status } }) as const;
  await save(change("cancelled"));
  await save(appointment("two"));
  expect(await commit(change("booked"))).toEqual(taken);
});

it("changes a record only at the version the person saw", async () => {
  const { commit, save } = await open(clinic);
  await save(marlow);
  const seen = await save(appointment("one", { reminders: 1 }));
  const change = {
    type: "update",
    collection: "appointments",
    id: "one",
    ifVersion: seen!.version,
    changes: { patient: "Asha Rao" },
  } as const;
  expect(await save(change)).toMatchObject({ patient: "Asha Rao", reminders: 1 });
  expect(await commit({ ...change, changes: { patient: "Ben" } })).toEqual({
    status: "conflict",
    operation: 0,
  });
});

const classes = {
  classes: { fields: { name: { type: "text" }, places: { type: "integer", required: true } } },
  bookings: {
    fields: {
      class: { type: "reference", collection: "classes", required: true },
      student: { type: "text", required: true },
    },
  },
} satisfies Collections;
const yoga = { type: "create", collection: "classes", id: "yoga", values: { places: 1 } } as const;

function book(student: string) {
  return [
    {
      type: "update",
      collection: "classes",
      id: "yoga",
      by: { places: -1 },
      if: { places: { gte: 1 } },
    },
    {
      type: "create",
      collection: "bookings",
      id: "booking-" + student,
      values: { class: "yoga", student },
    },
  ] as const;
}

it("gives the last place to one of two people who book at once", async () => {
  const { commit, save, invoke } = await open(classes);
  await save(yoga);
  const results = await Promise.all([commit(...book("asha")), commit(...book("ben"))]);
  expect(results.map(({ status }) => status).sort()).toEqual(["saved", "unmet"]);
  expect(await invoke("count", { collection: "bookings" })).toBe(1);
  expect(await invoke("get", { collection: "classes", id: "yoga" })).toMatchObject({ places: 0 });
});

it("keeps a number within its limits when several people change it at once", async () => {
  const { commit, save, invoke } = await open({
    classes: { fields: { places: { type: "integer", required: true, min: 0, max: 2 } } },
  });
  await save({ ...yoga, values: { places: 2 } });
  const change = (places: number) =>
    commit({ type: "update", collection: "classes", id: "yoga", by: { places } });
  const results = await Promise.all([change(-1), change(-1), change(-1)]);
  expect(results.map(({ status }) => status).sort()).toEqual(["invalid", "saved", "saved"]);
  expect(await change(-1)).toEqual({ status: "invalid", operation: 0, errors: { places: "min" } });
  expect(await change(3)).toMatchObject({ errors: { places: "max" } });
  expect(await invoke("get", { collection: "classes", id: "yoga" })).toMatchObject({ places: 0 });
});

it("tells a guest who retries after taking the last place that they have it", async () => {
  const { commit, save, invoke } = await open(classes);
  await save(yoga);
  const [take, booking] = book("asha");
  const keyed = { ...booking, key: "request-1" };
  await save(take, keyed);
  expect(await commit(take, { ...keyed, id: "retry" })).toMatchObject({
    status: "exists",
    operation: 1,
    record: { id: booking.id },
  });
  expect(await invoke("count", { collection: "bookings" })).toBe(1);
});

it("saves nothing when a later operation in the batch is refused", async () => {
  const { commit, save, invoke } = await open(classes);
  await save({ ...yoga, values: { places: 5 } });
  expect(
    await commit(...book("asha"), {
      type: "check",
      collection: "classes",
      id: "yoga-advanced",
    }),
  ).toEqual({ status: "missing", operation: 2 });
  expect(await invoke("count", { collection: "bookings" })).toBe(0);
  expect(await invoke("get", { collection: "classes", id: "yoga" })).toMatchObject({ places: 5 });
});

it("refuses to delete a record that others still point at", async () => {
  const { commit, save, invoke } = await open(classes);
  await save(yoga, book("asha")[1]);
  const remove = { type: "delete", collection: "classes", id: "yoga" } as const;
  expect(await commit(remove)).toEqual({ status: "referenced", operation: 0, by: "bookings" });
  await save({ type: "delete", collection: "bookings", id: "booking-asha" }, remove);
  expect(await invoke("count", { collection: "classes" })).toBe(0);
});

it("filters, sorts and pages without losing or repeating records that tie", async () => {
  const { save, invoke } = await open(clinic);
  await save(marlow, chen);
  await save(
    ...["09", "10", "11"].flatMap((hour) => {
      const startsAt = `2027-01-04T${hour}:00:00.000Z`;
      return [
        appointment("asha-" + hour, { startsAt }),
        appointment("ben-" + hour, { startsAt, dentist: "chen", patient: "Ben", reminders: 1 }),
      ];
    }),
  );
  const query = { collection: "appointments", orderBy: { startsAt: "desc" }, limit: 3 } as const;
  const first = await invoke<RecordPage>("list", query);
  const rest = await invoke<RecordPage>("list", { ...query, cursor: first.nextCursor });
  expect(rest.nextCursor).toBeNull();
  const seen = [...first.items, ...rest.items].map(({ id }) => id);
  expect(seen.map((id) => id.slice(-2))).toEqual(["11", "11", "10", "10", "09", "09"]);
  expect(new Set(seen).size).toBe(6);

  const count = (where: Filters) => invoke("count", { collection: "appointments", where });
  expect(
    await count({ patient: { contains: "EN" }, startsAt: { gt: "2027-01-04T09:30:00.000Z" } }),
  ).toBe(2);
  expect(await count({ dentist: { in: ["marlow"] }, reminders: null })).toBe(3);
});

it("rejects a filter it cannot honour instead of widening the query", async () => {
  const { invoke } = await open(clinic);
  const list = invoke("list", { collection: "dentists", where: { nmae: "Dr Chen" } });
  await expect(list).rejects.toThrow("Cannot filter by dentists.nmae");
});
