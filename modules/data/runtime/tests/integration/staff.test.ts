import type { StoredRecord } from "@repo/data-contract";
import type { Json } from "@repo/protocol";
import type { ActionResult, DeleteResult, RowPage, SaveResult } from "@repo/studio-contract/site";
import { expect, it } from "vitest";

import { open, type Collections } from "../site.ts";

const status = {
  type: "select",
  options: ["booked", "cancelled"],
  required: true,
  readOnly: true,
  default: "booked",
} as const;
const visits = {
  fields: { patient: { type: "text", required: true }, status },
} satisfies Collections[string];

it("lets staff add a record, and change or delete the version they saw, but not a read-only field", async () => {
  const { staff, invoke } = await open({ visits });
  const saved = await staff<SaveResult>("visits.create", {
    key: "form-1",
    values: { patient: "Asha" },
  });
  if (saved.status !== "saved" || !saved.row) throw new Error("The record was not saved.");
  const { id, version = "" } = saved.row;
  expect(saved.row).toMatchObject({ patient: "Asha", status: "booked" });
  expect((await staff<RowPage>("visits.list", {})).items).toEqual([saved.row]);
  const update = (changes: Json) => staff<SaveResult>("visits.update", { id, version, changes });
  expect(await update({ status: "cancelled" })).toEqual({
    status: "invalid",
    errors: { status: "invalid" },
  });
  expect(await update({ patient: "Asha Rao" })).toMatchObject({
    status: "saved",
    row: { id, patient: "Asha Rao" },
  });
  expect(await update({ patient: "Ben" })).toEqual({ status: "conflict" });

  const remove = (seen: string) => staff<DeleteResult>("visits.delete", { id, version: seen });
  expect(await remove(version)).toEqual({ status: "conflict" });
  const current = await invoke<StoredRecord>("get", { collection: "visits", id });
  expect(current).toMatchObject({ patient: "Asha Rao" });
  expect(await remove(current.version)).toEqual({ status: "deleted" });
});

it("runs an action in the site only for the reviewed record, while it still matches", async () => {
  const calls: Json[] = [];
  const cancel = {
    label: "Cancel",
    when: { status: { booked: true, cancelled: false } },
    input: { reason: { type: "text", required: true } },
  } as const;
  const { staff, save } = await open(
    { visits: { ...visits, actions: { cancel } } },
    {
      handlers: ["action:visits.cancel"],
      async answer(_handler, input) {
        calls.push(input);
        return { status: "refused", message: "Asha has already arrived." };
      },
    },
  );
  const add = (id: string, values: { patient: string; status?: string }) =>
    save({ type: "create", collection: "visits", id, values });
  const visit = await add("one", { patient: "Asha" });
  const gone = await add("two", { patient: "Ben", status: "cancelled" });
  const run = (id: string, version = "", input: Json = { reason: "Ill" }) =>
    staff<ActionResult>("visits.run.cancel", { id, version, key: "press-1", input });
  expect(await run("one", visit?.version, {})).toMatchObject({ errors: { reason: "required" } });
  expect(await run("one", "earlier")).toEqual({ status: "conflict" });
  expect(await run("two", gone?.version)).toEqual({ status: "conflict" });
  expect(calls).toEqual([]);

  const refused = { status: "refused", message: "Asha has already arrived." };
  expect(await run("one", visit?.version)).toEqual(refused);
  const priya = { id: "priya", email: "priya@clinic.example", owner: false };
  expect(calls).toEqual([
    { staff: priya, record: visit, key: "press-1", input: { reason: "Ill" } },
  ]);
});

it("keeps internal collections and fields to the site's own code", async () => {
  const { staff, save, invoke } = await open({
    visits: { fields: { token: { type: "text", internal: true }, ...visits.fields } },
    bookedTimes: {
      internal: true,
      fields: { visit: { type: "reference", collection: "visits", required: true } },
    },
  });
  await save({
    type: "create",
    collection: "visits",
    id: "one",
    values: { patient: "Asha", token: "t-1" },
  });
  await save({ type: "create", collection: "bookedTimes", id: "nine", values: { visit: "one" } });
  const { items } = await staff<RowPage>("visits.list", {});
  expect(items).toMatchObject([{ id: "one", patient: "Asha" }]);
  expect(items[0]).not.toHaveProperty("token");
  await expect(staff("visits.list", { where: { token: "t-1" } })).rejects.toThrow(
    'cannot filter by "token"',
  );
  const update = { id: "one", version: items[0]?.version ?? "", changes: { token: "t-2" } };
  expect(await staff("visits.update", update)).toMatchObject({ status: "invalid" });
  await expect(staff("bookedTimes.list", {})).rejects.toThrow("Unknown staff operation.");
  expect(
    await invoke("get", { collection: "bookedTimes", id: "nine", include: ["visit"] }),
  ).toMatchObject({ visit: { patient: "Asha", token: "t-1" } });
});
