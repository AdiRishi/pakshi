import type { ActionResult, CommitResult, StoredRecord } from "@repo/data-contract";
import type { Json } from "@repo/protocol";
import { expect, it } from "vitest";

import { open, type Collections } from "../site.ts";

const walks = {
  bookings: {
    label: "Bookings",
    fields: {
      contact: { type: "text", required: true },
      confirmedDate: { type: "date", readOnly: true },
    },
    actions: {
      confirm: { label: "Confirm a date", input: { date: { type: "date", required: true } } },
    },
  },
} satisfies Collections;

const handlers = ["action:bookings.confirm"];

function booked(result: CommitResult): StoredRecord {
  if (result.status !== "saved" || !result.record) throw new Error("The record was not saved.");
  return result.record;
}

it("lets staff create and edit records but not a field only the site may change", async () => {
  const { staff } = await open(walks);
  const saved = booked(
    await staff("create", {
      collection: "bookings",
      key: "add-1",
      values: { contact: "sam@example.com" },
    }),
  );
  expect(
    await staff("update", {
      collection: "bookings",
      id: saved.id,
      version: saved.version,
      changes: { confirmedDate: "2027-01-04" },
    }),
  ).toEqual({ status: "invalid", operation: 0, errors: { confirmedDate: "readOnly" } });
  const edited = booked(
    await staff("update", {
      collection: "bookings",
      id: saved.id,
      version: saved.version,
      changes: { contact: "sam@clubs.example" },
    }),
  );
  expect(edited).toMatchObject({ contact: "sam@clubs.example" });
  expect(
    await staff("update", {
      collection: "bookings",
      id: saved.id,
      version: saved.version,
      changes: { contact: "late@example.com" },
    }),
  ).toEqual({ status: "conflict", operation: 0 });
  expect(
    await staff("list", { collection: "bookings", where: { contact: "sam@clubs.example" } }),
  ).toEqual({ items: [edited], nextCursor: null });
});

it("adds a record once when staff repeat it after a lost reply", async () => {
  const { staff, invoke } = await open(walks);
  const add = (key: string) =>
    staff<CommitResult>("create", {
      collection: "bookings",
      key,
      values: { contact: "sam@example.com" },
    });
  const first = booked(await add("form-1"));
  expect(await add("form-1")).toMatchObject({ status: "exists", record: { id: first.id } });
  expect(await invoke("count", { collection: "bookings" })).toBe(1);
  expect(booked(await add("form-2")).id).not.toBe(first.id);
});

it("gives staff the default of a field that only the site may set", async () => {
  const status = { type: "select", options: ["booked", "cancelled"] } as const;
  const visits = {
    fields: {
      patient: { type: "text", required: true },
      status: { ...status, required: true, readOnly: true, default: "booked" },
      minutes: { type: "integer", default: 30 },
    },
    actions: { move: { label: "Move", input: { minutes: { type: "integer", default: 15 } } } },
  } satisfies Collections[string];
  const inputs: Json[] = [];
  const { staff } = await open(
    { visits },
    {
      handlers: ["action:visits.move"],
      async answer(_handler, input) {
        inputs.push(input);
        return { status: "done" };
      },
    },
  );
  const create = (values: Json) =>
    staff<CommitResult>("create", { collection: "visits", key: crypto.randomUUID(), values });
  const asha = booked(await create({ patient: "Asha" }));
  expect(asha).toMatchObject({ status: "booked", minutes: 30 });
  expect(booked(await create({ patient: "Ben", minutes: null }))).not.toHaveProperty("minutes");
  expect(await create({ patient: "Chloe", status: "cancelled" })).toMatchObject({
    errors: { status: "readOnly" },
  });
  const { id, version } = asha;
  await staff("action", {
    collection: "visits",
    action: "move",
    id,
    version,
    key: "one",
    input: {},
  });
  expect(inputs).toMatchObject([{ input: { minutes: 15 } }]);
});

it("runs an action in the site with the staff member, the reviewed record and checked input", async () => {
  const calls: { handler: string; input: Json }[] = [];
  const { staff } = await open(walks, {
    handlers,
    async answer(handler, input) {
      calls.push({ handler, input });
      return { status: "refused", message: "Sam asked for Tuesday." };
    },
  });
  const record = booked(
    await staff("create", {
      collection: "bookings",
      key: "add-1",
      values: { contact: "sam@example.com" },
    }),
  );
  const act = (input: Json, version = record.version) =>
    staff<ActionResult>("action", {
      collection: "bookings",
      action: "confirm",
      id: record.id,
      version,
      key: "press-1",
      input,
    });

  expect(await act({ date: "soon" })).toEqual({ status: "invalid", errors: { date: "invalid" } });
  expect(await act({ date: "2027-01-04" }, "earlier")).toEqual({ status: "conflict" });
  expect(calls).toEqual([]);
  expect(await act({ date: "2027-01-04" })).toEqual({
    status: "refused",
    message: "Sam asked for Tuesday.",
  });
  expect(calls).toEqual([
    {
      handler: "action:bookings.confirm",
      input: {
        staff: { id: "priya", email: "priya@clinic.example", owner: false },
        record,
        key: "press-1",
        input: { date: "2027-01-04" },
      },
    },
  ]);
});

it("runs an action that starts from no record", async () => {
  const inputs: Json[] = [];
  const book = { label: "Book", record: false, input: { contact: { type: "text" } } } as const;
  const { staff } = await open(
    { bookings: { ...walks.bookings, actions: { ...walks.bookings.actions, book } } },
    {
      handlers: [...handlers, "action:bookings.book"],
      async answer(_handler, input) {
        inputs.push(input);
        return { status: "done", message: "Booked" };
      },
    },
  );
  const act = (action: string) =>
    staff("action", {
      collection: "bookings",
      action,
      key: "press-1",
      input: { contact: "sam@example.com" },
    });
  expect(await act("book")).toEqual({ status: "done", message: "Booked" });
  expect(inputs).toMatchObject([{ record: null, input: { contact: "sam@example.com" } }]);
  const confirm = staff("action", {
    collection: "bookings",
    action: "confirm",
    key: "press-2",
    input: { date: "2027-01-04" },
  });
  await expect(confirm).rejects.toThrow("Send its id and version");
});

it("shows staff the message when the site's action throws", async () => {
  const { staff } = await open(walks, {
    handlers,
    answer: async () => {
      throw new Error("The calendar is offline.");
    },
  });
  const { id, version } = booked(
    await staff("create", {
      collection: "bookings",
      key: "add-1",
      values: { contact: "sam@example.com" },
    }),
  );
  expect(
    await staff("action", {
      collection: "bookings",
      action: "confirm",
      id,
      version,
      key: "press-1",
      input: { date: "2027-01-04" },
    }),
  ).toEqual({ status: "refused", message: "The calendar is offline." });
});

it("deletes the version staff saw, unless another record still refers to it", async () => {
  const { staff, invoke, save } = await open({
    members: { fields: { name: { type: "text", required: true } } },
    visits: { fields: { member: { type: "reference", collection: "members" } } },
  });
  const read = await save({
    type: "create",
    collection: "members",
    id: "asha",
    values: { name: "Asha" },
  });
  const edited = await save({
    type: "update",
    collection: "members",
    id: "asha",
    changes: { name: "Asha Rao" },
  });
  await save({ type: "create", collection: "visits", id: "first", values: { member: "asha" } });
  const remove = (version = "") => staff("delete", { collection: "members", id: "asha", version });

  expect(await remove(read?.version)).toEqual({ status: "conflict", operation: 0 });
  expect(await remove(edited?.version)).toEqual({
    status: "referenced",
    operation: 0,
    by: "visits",
  });
  expect(await invoke("count", { collection: "members" })).toBe(1);
  await save({ type: "delete", collection: "visits", id: "first" });
  expect(await remove(edited?.version)).toEqual({ status: "saved", record: null });
  expect(await remove(edited?.version)).toEqual({ status: "missing", operation: 0 });
});

it("refuses to delete a record that a collection of another release still refers to", async () => {
  const members = { fields: { name: { type: "text", required: true } } } as const;
  const visits = {
    fields: { member: { type: "reference", collection: "members" } },
  } as const;
  const newer = await open({ members, visits });
  const asha = await newer.save({
    type: "create",
    collection: "members",
    id: "asha",
    values: { name: "Asha" },
  });
  await newer.save({
    type: "create",
    collection: "visits",
    id: "first",
    values: { member: "asha" },
  });
  const rolledBack = await open({ members }, { hides: true });
  expect(
    await rolledBack.staff("delete", {
      collection: "members",
      id: "asha",
      version: asha?.version ?? "",
    }),
  ).toEqual({ status: "referenced", operation: 0 });
});
