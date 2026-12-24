import type { StoredRecord } from "@repo/data-contract";
import type { Json } from "@repo/protocol";
import type {
  ActionResult,
  DeleteResult,
  Row,
  RowPage,
  SaveResult,
  Title,
} from "@repo/studio-contract/site";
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
type Site = Awaited<ReturnType<typeof open>>;

/** Adds a row and reads it back, as Studio does when its list refreshes. */
async function add({ staff }: Site, page: string, values: Json): Promise<Row> {
  const saved = await staff<SaveResult>(page + ".create", { key: crypto.randomUUID(), values });
  if (saved.status !== "saved") throw new Error(JSON.stringify(saved));
  const { items } = await staff<RowPage>(page + ".list", {});
  const row = items.find(({ id }) => id === saved.id);
  if (!row) throw new Error("The list does not show the new row.");
  return row;
}

it("lets staff create and edit records but not a field only the site may change", async () => {
  const site = await open(walks);
  const saved = await add(site, "bookings", { contact: "sam@example.com" });
  const update = (changes: Json, version = saved.version ?? "") =>
    site.staff<SaveResult>("bookings.update", { id: saved.id, version, changes });
  expect(await update({ confirmedDate: "2027-01-04" })).toEqual({
    status: "invalid",
    errors: { confirmedDate: "invalid" },
  });
  expect(await update({ contact: "sam@clubs.example" })).toEqual({ status: "saved", id: saved.id });
  expect(await update({ contact: "late@example.com" })).toEqual({ status: "conflict" });
  const found = await site.staff<RowPage>("bookings.list", {
    where: { id: saved.id, createdAt: { gte: "2026-01-01T00:00:00.000Z" } },
  });
  expect(found).toMatchObject({ items: [{ id: saved.id }], nextCursor: null });
  expect(found.items[0]?.version).not.toBe(saved.version);
  expect(await site.staff("bookings.list", { where: { id: "another" } })).toMatchObject({
    items: [],
  });
});

it("adds a record once when staff repeat it after a lost reply", async () => {
  const { staff, invoke, save } = await open(walks);
  const create = (key: string) =>
    staff<SaveResult>("bookings.create", { key, values: { contact: "sam@example.com" } });
  const first = await create("form-1");
  if (first.status !== "saved" || !first.id) throw new Error("The record was not saved.");
  const { id } = first;
  expect(await create("form-1")).toEqual({ status: "exists", id, changed: false });
  await save({ type: "update", collection: "bookings", id, changes: { contact: "sam@b.example" } });
  expect(await create("form-1")).toEqual({ status: "exists", id, changed: true });
  expect(await invoke("count", { collection: "bookings" })).toBe(1);
  expect(await create("form-2")).toMatchObject({ status: "saved" });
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
  const site = await open(
    { visits },
    {
      handlers: ["action:visits.move"],
      async answer(_handler, input) {
        inputs.push(input);
        return { status: "done" };
      },
    },
  );
  const { id, version = "", ...asha } = await add(site, "visits", { patient: "Asha" });
  expect(asha).toMatchObject({ status: "booked", minutes: 30 });
  const ben = await add(site, "visits", { patient: "Ben", minutes: null });
  expect(ben["minutes"]).toBeUndefined();
  expect(
    await site.staff("visits.create", {
      key: "chloe",
      values: { patient: "Chloe", status: "cancelled" },
    }),
  ).toMatchObject({ errors: { status: "invalid" } });
  await site.staff("visits.run.move", { id, version, key: "one", input: {} });
  expect(inputs).toMatchObject([{ input: { minutes: 15 } }]);
});

it("runs an action in the site with the staff member, the reviewed record and checked input", async () => {
  const calls: { handler: string; input: Json }[] = [];
  const site = await open(walks, {
    handlers,
    async answer(handler, input) {
      calls.push({ handler, input });
      return { status: "refused", message: "Sam asked for Tuesday." };
    },
  });
  const { id, version = "" } = await add(site, "bookings", { contact: "sam@example.com" });
  const act = (input: Json, seen: Json = { version }) =>
    site.staff<ActionResult>("bookings.run.confirm", {
      id,
      ...Object(seen),
      key: "press-1",
      input,
    });

  expect(await act({ date: "soon" })).toEqual({ status: "invalid", errors: { date: "invalid" } });
  expect(await act({ date: "2027-01-04" }, { version: "earlier" })).toEqual({ status: "conflict" });
  await expect(act({ date: "2027-01-04" }, {})).rejects.toThrow("Send the version");
  expect(calls).toEqual([]);
  expect(await act({ date: "2027-01-04" })).toEqual({
    status: "refused",
    message: "Sam asked for Tuesday.",
  });
  const record = await site.invoke<StoredRecord>("get", { collection: "bookings", id });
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
    { bookings: { ...walks.bookings, actions: { book } } },
    {
      handlers: ["action:bookings.book"],
      async answer(_handler, input) {
        inputs.push(input);
        return { status: "done", message: "Booked" };
      },
    },
  );
  const press = { key: "press-1", input: { contact: "sam@example.com" } };
  expect(await staff("bookings.run.book", press)).toEqual({ status: "done", message: "Booked" });
  expect(inputs).toMatchObject([{ record: null, input: { contact: "sam@example.com" } }]);
});

it("shows staff the message when the site's action throws", async () => {
  const site = await open(walks, {
    handlers,
    answer: async () => {
      throw new Error("The calendar is offline.");
    },
  });
  const { id, version = "" } = await add(site, "bookings", { contact: "sam@example.com" });
  const input = { date: "2027-01-04" };
  expect(await site.staff("bookings.run.confirm", { id, version, key: "press-1", input })).toEqual({
    status: "refused",
    message: "The calendar is offline.",
  });
});

const club = {
  members: { fields: { name: { type: "text", required: true } } },
  visits: {
    label: { en: "Visits", fr: "Visites" },
    fields: {
      member: { type: "reference", collection: "members" },
      guests: { type: "reference", collection: "members", many: true },
    },
  },
} satisfies Collections;

it("deletes the version staff saw, unless another record still refers to it", async () => {
  const site = await open(club);
  const asha = await add(site, "members", { name: "Asha" });
  const { id } = asha;
  await site.staff("members.update", {
    id,
    version: asha.version ?? "",
    changes: { name: "Asha Rao" },
  });
  const visit = await add(site, "visits", { member: id });
  const remove = (version = "") => site.staff<DeleteResult>("members.delete", { id, version });

  expect(await remove(asha.version)).toEqual({ status: "conflict" });
  const { version } = await site.invoke<StoredRecord>("get", { collection: "members", id });
  expect(await remove(version)).toEqual({ status: "referenced", by: club.visits.label });
  expect(await site.invoke("count", { collection: "members" })).toBe(1);
  await site.save({ type: "delete", collection: "visits", id: visit.id });
  expect(await remove(version)).toEqual({ status: "deleted" });
  expect(await remove(version)).toEqual({ status: "missing" });
});

it("refuses to delete a record that a collection of another release still refers to", async () => {
  const newer = await open(club);
  const { id, version = "" } = await add(newer, "members", { name: "Asha" });
  await add(newer, "visits", { member: id });
  const rolledBack = await open({ members: club.members }, { hides: true });
  expect(await rolledBack.staff("members.delete", { id, version })).toEqual({
    status: "referenced",
  });
});

it("lists the IDs behind each reference and names them for staff", async () => {
  const site = await open(club);
  const asha = await add(site, "members", { name: "Asha" });
  const ben = await add(site, "members", { name: "Ben" });
  const visit = await add(site, "visits", { member: asha.id, guests: [ben.id, asha.id] });
  expect(visit).toMatchObject({ member: asha.id, guests: [ben.id, asha.id] });
  const titles = (wanted: { ids: string[] } | { search: string }) =>
    site.staff<readonly Title[]>("visits.titles", { collection: "members", ...wanted });
  expect(await titles({ ids: [ben.id] })).toEqual([{ id: ben.id, title: "Ben" }]);
  expect(await titles({ search: "" })).toEqual([
    { id: asha.id, title: "Asha" },
    { id: ben.id, title: "Ben" },
  ]);
  expect(await titles({ search: "ASH" })).toEqual([{ id: asha.id, title: "Asha" }]);
  await expect(site.staff("visits.titles", { collection: "guides" })).rejects.toThrow(
    'The site has no "guides" collection.',
  );
});

const clinic = {
  appointments: {
    label: "Appointments",
    fields: { patient: { type: "text", required: true } },
  },
  bookedTimes: {
    internal: true,
    fields: {
      at: { type: "text", required: true, unique: true },
      appointment: { type: "reference", collection: "appointments", required: true },
    },
  },
} satisfies Collections;

it("lists records in the collection's own order unless staff ask for another", async () => {
  const at = { type: "date", required: true } as const;
  const site = await open({ visits: { fields: { at }, orderBy: { at: "desc" } } });
  for (const day of ["2027-01-05", "2027-01-07", "2027-01-06"])
    await add(site, "visits", { at: day });
  const days = async (query: Json) =>
    (await site.staff<RowPage>("visits.list", query)).items.map((row) => row["at"]);
  expect(await days({})).toEqual(["2027-01-07", "2027-01-06", "2027-01-05"]);
  expect(await days({ orderBy: { at: "asc" } })).toEqual([
    "2027-01-05",
    "2027-01-06",
    "2027-01-07",
  ]);
  await expect(open({ visits: { fields: { at }, orderBy: { day: "asc" } } })).rejects.toThrow(
    "Studio cannot show the page visits of data. Order it by one of these: createdAt",
  );
});

it("keeps an internal collection between the site's code and its database", async () => {
  const site = await open(clinic);
  const { id, version } = await add(site, "appointments", { patient: "Asha" });
  const time = { at: "09:00", appointment: id };
  const saved = await site.save({
    type: "create",
    collection: "bookedTimes",
    id: "one",
    values: time,
  });
  expect(
    await site.invoke("get", { collection: "bookedTimes", id: "one", include: ["appointment"] }),
  ).toEqual({
    ...saved,
    appointment: expect.objectContaining({ id, patient: "Asha" }),
  });

  await expect(site.staff("bookedTimes.list", {})).rejects.toThrow("Unknown staff operation.");
  await expect(site.staff("bookedTimes.delete", { id: "one" })).rejects.toThrow(
    "Unknown staff operation.",
  );
  await expect(site.staff("appointments.titles", { collection: "bookedTimes" })).rejects.toThrow(
    'The site has no "bookedTimes" collection.',
  );
  expect(await site.staff("appointments.delete", { id, version: version ?? "" })).toEqual({
    status: "referenced",
  });

  // Its records are untouched when staff may see them again.
  const { bookedTimes, appointments } = clinic;
  const visible = await open({ appointments, bookedTimes: { fields: bookedTimes.fields } });
  expect(await visible.staff("bookedTimes.list", {})).toMatchObject({
    items: [{ id: "one", ...time }],
  });
});

it("refuses a release in which staff would meet an internal collection", async () => {
  const slot = { type: "reference", collection: "bookedTimes" } as const;
  const { appointments, bookedTimes } = clinic;
  const book = { label: "Book", record: false } as const;
  await expect(
    open({ bookedTimes, appointments: { ...appointments, fields: { slot } } }),
  ).rejects.toThrow(
    "Staff see appointments.slot, so it cannot point at bookedTimes, which is internal.",
  );
  await expect(
    open({
      bookedTimes,
      appointments: { ...appointments, actions: { book: { ...book, input: { slot } } } },
    }),
  ).rejects.toThrow("Staff see appointments.actions.book.slot");
  await expect(
    open({ appointments, bookedTimes: { ...bookedTimes, actions: { book } } }),
  ).rejects.toThrow("Staff cannot see bookedTimes, so remove its actions or internal: true.");
});

it("keeps an internal field to the site's code, and refuses one that staff would have to fill in", async () => {
  const patient = { type: "text", required: true } as const;
  const token = { type: "text", internal: true } as const;
  const site = await open({ visits: { fields: { token, patient } } });
  await site.save({
    type: "create",
    collection: "visits",
    id: "one",
    values: { patient: "Asha", token: "t-1" },
  });
  const { items } = await site.staff<RowPage>("visits.list", {});
  expect(items).toEqual([expect.not.objectContaining({ token: "t-1" })]);
  expect(await site.staff("visits.titles", { collection: "visits" })).toEqual([
    { id: "one", title: "Asha" },
  ]);
  await expect(site.staff("visits.list", { where: { token: "t-1" } })).rejects.toThrow(
    'cannot filter by "token"',
  );
  const update = { id: "one", version: items[0]?.version ?? "", changes: { token: "t-2" } };
  expect(await site.staff("visits.update", update)).toMatchObject({ status: "invalid" });
  expect(await site.invoke("get", { collection: "visits", id: "one" })).toMatchObject({
    token: "t-1",
  });
  await expect(
    open({ visits: { fields: { patient, token: { ...token, required: true } } } }),
  ).rejects.toThrow("Give visits.token a default.");
});

it("offers an action only for records that match, and refuses it for the others", async () => {
  const visits = {
    fields: {
      patient: { type: "text", required: true },
      status: {
        type: "select",
        options: ["booked", "cancelled"],
        required: true,
        readOnly: true,
        default: "booked",
      },
      paid: { type: "boolean", required: true, default: false },
      token: { type: "text", internal: true, required: true, default: "none" },
    },
  } satisfies Collections[string];
  const when = { status: { booked: true, cancelled: false }, paid: false };
  const cancel = { label: "Cancel visit", when };
  const ran: Json[] = [];
  const site = await open(
    { visits: { ...visits, actions: { cancel } } },
    {
      handlers: ["action:visits.cancel"],
      async answer(_handler, input) {
        ran.push(input);
        return { status: "done" };
      },
    },
  );
  const [entry] = await site.pages();
  expect(entry?.actions).toEqual([{ name: "cancel", record: true, input: {}, ...cancel }]);
  const run = async (id: string, status: string, paid: boolean) => {
    const values = { patient: "Asha", status, paid };
    const saved = await site.save({ type: "create", collection: "visits", id, values });
    const seen = { id, version: saved?.version ?? "", key: id, input: {} };
    return site.staff<ActionResult>("visits.run.cancel", seen);
  };
  expect(await run("open", "booked", false)).toEqual({ status: "done" });
  expect(await run("gone", "cancelled", false)).toEqual({ status: "conflict" });
  expect(await run("paid", "booked", true)).toEqual({ status: "conflict" });
  expect(ran).toMatchObject([{ record: { id: "open" } }]);

  for (const [broken, message] of [
    [
      { when: { status: { booked: true } } },
      'Say whether visits.status counts when it is "cancelled"',
    ],
    [{ when: { token: "x" } }, "The action cancel cannot depend on visits.token."],
    [{ when, record: false }, "visits.actions.cancel starts from no record"],
  ] as const)
    await expect(
      open({ visits: { ...visits, actions: { cancel: { label: "Cancel visit", ...broken } } } }),
    ).rejects.toThrow(message);
});
