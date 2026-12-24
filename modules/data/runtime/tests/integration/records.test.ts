import type { Filters, RecordPage, StoredRecord } from "@repo/data-contract";
import type { JsonObject } from "@repo/protocol";
import { env } from "cloudflare:workers";
import { expect, it, onTestFinished, vi } from "vitest";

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
  await save(marlow, {
    type: "create",
    collection: "treatments",
    id: "polish",
    values: { name: "Polish" },
  });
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
    values: { ...values, dentist: "marlow", treatments: ["polish"] },
  });

  expect(saved).toEqual({
    ...values,
    id: "one",
    version: expect.any(String),
    createdAt: expect.stringMatching(/^\d{4}-.*Z$/u),
    updatedAt: saved?.createdAt,
    dentistId: "marlow",
    treatmentsIds: ["polish"],
  });
  expect(await invoke("get", { collection: "appointments", id: "one" })).toEqual(saved);
  const { results } = await env.DB.prepare(
    "SELECT patient, dentist_id, starts_at, paid, price FROM data_appointments",
  ).all();
  expect(results).toEqual([
    {
      patient: "Asha",
      dentist_id: "marlow",
      starts_at: "2027-01-04T09:00:00.000Z",
      paid: 0,
      price: 4550,
    },
  ]);
});

it("names each field that stops a write and saves nothing", async () => {
  const { commit, invoke } = await open(clinic);
  expect(
    await commit({
      type: "create",
      collection: "appointments",
      id: "one",
      values: { patient: " ", startsAt: "tomorrow", status: "maybe", colour: "blue" },
    }),
  ).toEqual({
    status: "invalid",
    operation: 0,
    errors: {
      patient: "required",
      dentist: "required",
      startsAt: "invalid",
      status: "invalid",
      colour: "invalid",
    },
  });
  expect(await commit(appointment("one", { dentist: "nobody" }))).toEqual({
    status: "invalid",
    operation: 0,
    errors: { dentist: "reference" },
  });
  expect(await invoke("count", { collection: "appointments" })).toBe(0);
});

it("refuses a second appointment for the same dentist and time", async () => {
  const { commit, save } = await open(clinic);
  await save(marlow, chen);
  await save(appointment("one"));
  expect(await commit(appointment("two", { patient: "Ben" }))).toEqual({
    status: "duplicate",
    collection: "appointments",
    fields: ["dentist", "startsAt"],
  });
  expect(await commit(appointment("three", { dentist: "chen" }))).toMatchObject({
    status: "saved",
  });
});

it("frees a time when its appointment is cancelled, and guards it when one returns", async () => {
  const { fields } = clinic.appointments;
  const appointments = {
    fields: { ...fields, paid: { ...fields.paid, required: true } },
    unique: [
      {
        fields: ["dentist", "startsAt"],
        when: { status: { booked: true, cancelled: false }, paid: true },
      },
    ],
  } satisfies Collections[string];
  const { save, commit } = await open({ ...clinic, appointments });
  await save(marlow);
  const paid = (id: string, status = "booked") => appointment(id, { status, paid: true });
  await save(paid("one"));
  const taken = {
    status: "duplicate",
    collection: "appointments",
    fields: ["dentist", "startsAt"],
  };
  expect(await commit(paid("two"))).toEqual(taken);
  await save(appointment("unpaid", { paid: false }));
  await save(paid("cancelled", "cancelled"));

  const change = (id: string, status: string) =>
    ({ type: "update", collection: "appointments", id, changes: { status } }) as const;
  await save(change("one", "cancelled"));
  await save(paid("two"));
  expect(await commit(change("one", "booked"))).toEqual(taken);
});

it("swaps two appointments once one of them has let go of its time", async () => {
  const unique = [
    { fields: ["dentist", "startsAt"], when: { status: { booked: true, cancelled: false } } },
  ];
  const { save, commit } = await open({
    ...clinic,
    appointments: { ...clinic.appointments, unique },
  });
  const [nine, ten] = ["2027-01-04T09:00:00.000Z", "2027-01-04T10:00:00.000Z"];
  await save(marlow);
  await save(appointment("one", { startsAt: nine }), appointment("two", { startsAt: ten }));
  const change = (id: string, changes: JsonObject) =>
    ({ type: "update", collection: "appointments", id, changes }) as const;
  const second = change("two", { startsAt: nine });
  expect(await commit(second, change("one", { startsAt: ten }))).toMatchObject({
    status: "duplicate",
  });
  await save(change("one", { status: "cancelled" }));
  await save(second, change("one", { startsAt: ten, status: "booked" }));
});

it("changes a record only at the version the person saw", async () => {
  const { commit, save } = await open(clinic);
  await save(marlow);
  const seen = await save(appointment("one"));
  const change = { type: "update", collection: "appointments", id: "one" } as const;
  const renamed = await save({
    ...change,
    ifVersion: seen!.version,
    changes: { patient: "Asha Rao", reminders: 2 },
  });
  expect(renamed).toMatchObject({ patient: "Asha Rao", reminders: 2, status: "booked" });
  expect(renamed!.version).not.toBe(seen!.version);

  expect(
    await commit({ ...change, ifVersion: seen!.version, changes: { patient: "Ben" } }),
  ).toEqual({ status: "conflict", operation: 0 });
  expect(await commit({ ...change, id: "gone", changes: { patient: "Ben" } })).toEqual({
    status: "missing",
    operation: 0,
  });
  const cleared = await save({ ...change, changes: { reminders: null } });
  expect(cleared).not.toHaveProperty("reminders");
  expect(await commit({ ...change, changes: { patient: null } })).toMatchObject({
    status: "invalid",
    errors: { patient: "required" },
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
  expect(await env.DB.prepare("SELECT count(*) AS n FROM data_refusals").first("n")).toBe(0);
});

it("tells a guest who retries after taking the last place that they have it", async () => {
  const { commit, save } = await open(classes);
  await save(yoga);
  const [take, booking] = book("asha");
  const keyed = { ...booking, key: "request-1" };
  await save(take, keyed);
  expect(await commit(take, { ...keyed, id: "retry" })).toMatchObject({
    status: "exists",
    operation: 1,
    record: { id: booking.id },
  });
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

it("keeps every concurrent increment", async () => {
  const { save, invoke } = await open(classes);
  await save({ ...yoga, values: { places: 0 } });
  const add = { type: "update", collection: "classes", id: "yoga", by: { places: 1 } } as const;
  await Promise.all(Array.from({ length: 12 }, () => save(add)));
  expect(await invoke("get", { collection: "classes", id: "yoga" })).toMatchObject({ places: 12 });
});

it("returns the first record when a keyed create is repeated", async () => {
  const { commit, save, invoke } = await open(classes);
  const first = await save({ ...yoga, key: "import-1" });
  await save({ type: "update", collection: "classes", id: "yoga", changes: { places: 9 } });
  const repeat = { ...yoga, id: "other", key: "import-1" };
  expect(await commit(repeat, { ...yoga, id: "extra" })).toMatchObject({
    status: "exists",
    operation: 0,
    record: { id: first!.id, places: 9 },
  });
  expect(await invoke("count", { collection: "classes" })).toBe(1);
});

it("explains a batch that holds nothing or too much", async () => {
  const { commit } = await open(classes);
  const limit = "A batch saves between 1 and 50 operations.";
  await expect(commit()).rejects.toThrow(limit);
  const many = Array.from({ length: 51 }, (_, index) => ({ ...yoga, id: "class-" + index }));
  await expect(commit(...many)).rejects.toThrow(limit);
});

it("lets a new record point at one created earlier in the same batch", async () => {
  const { commit, invoke } = await open(classes);
  const [, booking] = book("asha");
  expect(await commit(booking, yoga)).toEqual({
    status: "invalid",
    operation: 0,
    errors: { class: "reference" },
  });
  expect(await commit(yoga, booking)).toEqual({ status: "saved", record: null });
  expect(
    await invoke("get", { collection: "bookings", id: booking.id, include: ["class"] }),
  ).toMatchObject({ class: { id: "yoga", places: 1 } });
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
  const times = ["09", "10", "11"].flatMap((hour) =>
    ["marlow", "chen"].map((dentist) => ({ hour, dentist })),
  );
  await save(
    ...times.map(({ hour, dentist }, index) =>
      appointment(`a${index}`, {
        dentist,
        startsAt: `2027-01-04T${hour}:00:00.000Z`,
        reminders: index % 2 ? index : null,
      }),
    ),
  );
  const query = { collection: "appointments", orderBy: { startsAt: "asc" }, limit: 2 } as const;
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page: RecordPage = await invoke("list", cursor ? { ...query, cursor } : query);
    expect(page.items.length).toBe(2);
    seen.push(...page.items.map(({ id }) => id));
    cursor = page.nextCursor;
  } while (cursor);
  expect(seen.toSorted()).toEqual(["a0", "a1", "a2", "a3", "a4", "a5"]);

  const count = (where: Filters) => invoke("count", { collection: "appointments", where });
  expect(await count({ dentist: "marlow" })).toBe(3);
  expect(await count({ startsAt: { gte: "2027-01-04T10:00:00.000Z" } })).toBe(4);
  expect(await count({ reminders: null })).toBe(3);
  expect(await count({ id: { in: ["a0", "a1", "zz"] } })).toBe(2);
  expect(await count({ status: "booked", dentist: { in: ["chen"] }, reminders: { gt: 1 } })).toBe(
    2,
  );
});

it("reaches every record while a loop deletes each page it has read", async () => {
  const { save, invoke } = await open(clinic);
  const dentists = ["a", "b", "c", "d", "e"];
  await save(
    ...dentists.map(
      (id) => ({ type: "create", collection: "dentists", id, values: { name: "Marlow" } }) as const,
    ),
  );
  const query = { collection: "dentists", limit: 2 };
  let cursor: string | null = null;
  const seen: string[] = [];
  do {
    const page: RecordPage = await invoke("list", cursor ? { ...query, cursor } : query);
    for (const { id } of page.items) {
      seen.push(id);
      await save({ type: "delete", collection: "dentists", id });
    }
    cursor = page.nextCursor;
  } while (cursor);
  expect(seen.toSorted()).toEqual(dentists);
});

it("finds text inside a field and records that lack a value", async () => {
  const { save, invoke } = await open({
    patients: {
      fields: {
        name: { type: "text" },
        born: { type: "date" },
        phones: { type: "list", of: { type: "text" } },
        family: { type: "reference", collection: "patients", many: true },
      },
    },
  });
  const add = (id: string, values: JsonObject) =>
    save({ type: "create", collection: "patients", id, values });
  await add("asha", { name: "Asha Rao", born: "1990-02-01", phones: ["0100"] });
  await add("ben", { name: "Ben 100%", phones: [], family: ["asha"] });
  await add("blank", { name: " \t" });
  const find = async (where: Filters) => {
    const page = await invoke<RecordPage>("list", {
      collection: "patients",
      where,
      orderBy: { id: "asc" },
    });
    return page.items.map(({ id }) => id);
  };
  expect(await find({ name: { contains: "RAO" } })).toEqual(["asha"]);
  expect(await find({ name: { contains: "0%" } })).toEqual(["ben"]);
  expect(await find({ name: { contains: "n 1".padEnd(80, "x") } })).toEqual([]);
  expect(await find({ name: { empty: true } })).toEqual(["blank"]);
  expect(await find({ born: { empty: true } })).toEqual(["ben", "blank"]);
  expect(await find({ phones: { empty: true } })).toEqual(["ben", "blank"]);
  expect(await find({ family: { empty: true } })).toEqual(["asha", "blank"]);
  await expect(find({ born: { contains: "1990" } })).rejects.toThrow("patients.born");
  await expect(find({ name: { contains: "" } })).rejects.toThrow("length of at least 1");
});

/** Counts the rows each request reads. D1 only reports them for `all` and for a batch. */
function countReads() {
  const reads: number[] = [];
  const prepare = env.DB.prepare.bind(env.DB);
  const batch = env.DB.batch.bind(env.DB);
  const spies = [
    vi.spyOn(env.DB, "prepare").mockImplementation((query) => {
      const statement = prepare(query);
      const bind = statement.bind.bind(statement);
      return Object.assign(statement, {
        bind(...values: (string | number)[]) {
          const bound = bind(...values);
          const raw = bound.raw.bind(bound);
          return Object.assign(bound, {
            async raw() {
              reads.push(
                (
                  await prepare(query)
                    .bind(...values)
                    .all()
                ).meta.rows_read,
              );
              return raw();
            },
          });
        },
      });
    }),
    vi.spyOn(env.DB, "batch").mockImplementation(async (statements) => {
      const results = await batch(statements);
      reads.push(results.reduce((total, { meta }) => total + meta.rows_read, 0));
      return results;
    }),
  ];
  onTestFinished(() => {
    for (const spy of spies) spy.mockRestore();
  });
  return reads;
}

it("reads about one page of rows for each page, however long the list is", async () => {
  const status = { type: "select", options: ["booked", "cancelled"], required: true } as const;
  const { invoke } = await open({
    visits: {
      fields: {
        day: { type: "date", required: true },
        status: { ...status, default: "booked" },
        recallOn: { type: "date" },
      },
      indexes: [["day"], ["status", "day"], ["status"], ["recallOn"]],
    },
  });
  // Half the visits have no status yet, as an older release leaves them, or no recall.
  await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
    INSERT INTO data_visits (id, day, status, recall_on, version, created_at, updated_at)
    SELECT printf('v%04d', i), date('2020-01-01', i || ' days'),
      CASE i % 4 WHEN 0 THEN 'booked' WHEN 1 THEN 'cancelled' END,
      CASE i % 2 WHEN 0 THEN date('2021-01-01', (i % 5) || ' days') END,
      'v', strftime('%Y-%m-%dT%H:%M:%fZ', 1e9 + i, 'unixepoch'), ''
    FROM n`).run();
  const reads = countReads();
  const lists = [
    {},
    { orderBy: { day: "desc" } },
    { orderBy: { status: "asc" } },
    { orderBy: { status: "desc" } },
    { orderBy: { recallOn: "asc" } },
    { orderBy: { recallOn: "desc" } },
    { where: { status: "booked" }, orderBy: { day: "asc" }, total: 1500 },
    { where: { status: "booked" }, orderBy: { day: "desc" }, total: 1500 },
  ] as const;
  for (const { total = 2000, ...query } of lists.map((list) => ({ total: undefined, ...list }))) {
    let cursor: string | null = null;
    const seen: string[] = [];
    do {
      const input = { collection: "visits", limit: 100, ...query };
      reads.length = 0;
      const page: RecordPage = await invoke("list", { ...input, ...(cursor && { cursor }) });
      expect({ query, few: Math.max(...reads) < 400 }).toEqual({ query, few: true });
      seen.push(...page.items.map(({ id }) => id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
  }
});

it("puts a value that an older release left out where its default belongs", async () => {
  const places = { type: "integer", required: true } as const;
  const { invoke, save } = await open({ walks: { fields: { places: { ...places, default: 5 } } } });
  const add = (id: string, count: number) =>
    save({ type: "create", collection: "walks", id, values: { places: count } });
  await add("small", 1);
  await add("unset", 5);
  await add("large", 9);
  await env.DB.prepare("UPDATE data_walks SET places = NULL WHERE id = 'unset'").run();
  for (const [direction, expected] of [
    ["asc", ["small", "unset", "large"]],
    ["desc", ["large", "unset", "small"]],
  ] as const) {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: RecordPage = await invoke("list", {
        collection: "walks",
        orderBy: { places: direction },
        limit: 1,
        ...(cursor && { cursor }),
      });
      seen.push(...page.items.map(({ id }) => id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(expected);
  }
});

it("rejects a filter, sort or cursor it cannot honour instead of widening the query", async () => {
  const { save, invoke } = await open(clinic);
  await save(marlow, chen);
  const list = (query: JsonObject) =>
    invoke<RecordPage>("list", { collection: "dentists", ...query });
  await expect(list({ where: { nmae: "Dr Chen" } })).rejects.toThrow(
    "Cannot filter by dentists.nmae",
  );
  await expect(list({ where: { name: 4 } })).rejects.toThrow("dentists.name");
  await expect(list({ orderBy: { phone: "asc" } })).rejects.toThrow("dentists.phone");
  await expect(list({ include: ["name"] })).rejects.toThrow("dentists.name");
  const { nextCursor } = await list({ limit: 1 });
  await expect(list({ limit: 1, where: { name: "Dr Chen" }, cursor: nextCursor })).rejects.toThrow(
    "different query",
  );
});

it("keeps many references in order and replaces them on update", async () => {
  const { save, invoke } = await open(clinic);
  const treatments = ["polish", "whiten", "xray"].map(
    (id) => ({ type: "create", collection: "treatments", id, values: { name: id } }) as const,
  );
  await save(marlow, ...treatments);
  const one = appointment("one");
  await save({ ...one, values: { ...one.values, treatments: ["xray", "polish"] } });
  const read = () =>
    invoke<StoredRecord>("get", { collection: "appointments", id: "one", include: ["treatments"] });
  expect(await read()).toMatchObject({
    treatmentsIds: ["xray", "polish"],
    treatments: [{ name: "xray" }, { name: "polish" }],
  });
  await save({
    type: "update",
    collection: "appointments",
    id: "one",
    changes: { treatments: ["whiten"] },
  });
  expect(await read()).toMatchObject({ treatmentsIds: ["whiten"] });
  expect(
    await invoke("count", { collection: "appointments", where: { treatments: "whiten" } }),
  ).toBe(1);
  expect(await invoke("count", { collection: "appointments", where: { treatments: "xray" } })).toBe(
    0,
  );
});
