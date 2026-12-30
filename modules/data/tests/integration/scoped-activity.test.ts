import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { asked, business, openDesk, perth, sydney } from "../desk.ts";

const collection = "requests";
const art = { kind: "entry", collection, id: "art" };
const dance = { ...art, id: "dance" };
const page = { cursor: null, search: null, total: true };
const entries = { ...page, kinds: ["entry"] };
const withId = Schema.Struct({ id: Schema.String });
const readPage = Schema.decodeUnknownSync(
  Schema.Struct({
    ok: Schema.Struct({
      items: Schema.NonEmptyArray(withId),
      nextCursor: Schema.NullOr(Schema.String),
    }),
  }),
);
const readNotes = Schema.decodeUnknownSync(Schema.Struct({ ok: Schema.NonEmptyArray(withId) }));
const editor = { role: "editor", target: null };

async function history() {
  const session = await openDesk();
  const { admin, assign, signInAs, desk, ask } = session;
  await admin("staff.save_role", { id: "desk", label: "Desk", can: ["activity.read"] });
  await assign("asha", [editor]);
  const owner = await signInAs("asha");
  const change = async (id: string, subject: string) => {
    const { record } = await desk.staff("records.open", { collection, id }, owner);
    expect(
      await ask("records.change", { collection, id, version: record.version, values: { subject } }),
    ).toHaveProperty("ok");
  };
  return { ...session, change };
}

it("counts and finds only assigned records, even by an old line ID or staff name", async () => {
  const { ask, change, signInAs, assign } = await history();
  await change("art", "Portraits");
  await change("dance", "Ballet");
  const line = readPage(await ask("activity.list", entries)).ok.items[0].id;
  await assign("ana", [sydney]);
  await signInAs("ana");
  expect(await ask("activity.list", { ...entries, limit: 1, search: "Asha" })).toMatchObject({
    ok: {
      total: 1,
      nextCursor: null,
      items: [
        {
          thing: { ...art, name: "Portraits" },
          changes: [{ before: "Sydney art", after: "Portraits" }],
        },
      ],
    },
  });
  for (const filter of [{ line }, { search: "Ballet" }, { thing: dance }])
    expect(await ask("activity.list", { ...entries, ...filter })).toMatchObject({
      ok: { total: 0, items: [] },
    });
  expect(await ask("activity.list", { ...entries, thing: art, search: "Portraits" })).toMatchObject(
    { ok: { total: 1 } },
  );
});

it("hides the old title and actor after a record moves out of reach", async () => {
  const { ask, desk, assign, signInAs } = await history();
  await assign("ben", [{ target: "syd", role: "editor" }]);
  const ben = await signInAs("ben");
  const { record } = await desk.staff("records.open", { collection, id: art.id }, ben);
  expect(
    await ask("records.change", {
      collection,
      id: "art",
      version: record.version,
      values: { subject: "Portraits" },
    }),
  ).toHaveProperty("ok");
  await assign("asha", [sydney]);
  await signInAs("asha");
  expect(await ask("activity.people", {})).toMatchObject({ ok: [{ name: "Ben" }] });
  await desk.write(
    [
      {
        change: "update",
        collection,
        id: "art",
        if: null,
        values: { branchId: "mel", subject: "Evening class" },
      },
    ],
    business,
  );
  expect(await ask("activity.list", { ...entries, search: "Portraits" })).toMatchObject({
    ok: { total: 0, items: [] },
  });
  expect(await ask("activity.people", {})).toEqual({ ok: [] });
});

it("chooses a readable representative and counts only readable members of a bulk change", async () => {
  const { ask, signInAs, assign } = await history();
  const id = crypto.randomUUID();
  const input = { collection, values: { seats: 8 } };
  await ask("records.change", input, undefined, {
    id,
    selection: { list: asked, ids: ["art", "dance"] },
  });
  expect(await ask("records.change", input, undefined, { id, selection: null })).toMatchObject({
    ok: { done: 2 },
  });
  await assign("ana", [sydney]);
  await signInAs("ana");
  for (const filter of [{}, { together: id }]) {
    expect(await ask("activity.list", { ...entries, ...filter })).toMatchObject({
      ok: {
        total: 1,
        items: [{ thing: art, together: { id, count: 1 }, changes: [{ before: 1, after: 8 }] }],
      },
    });
  }
  await assign("ana", []);
  expect(await ask("activity.list", { ...entries, together: id })).toMatchObject({
    ok: { total: 0, items: [] },
  });
});

it("lets a reader take notes and protects even their own note after revocation", async () => {
  const { ask, assign } = await openDesk();
  const about = art;
  expect(await ask("notes.write", { about, text: "Call today" })).toEqual({ ok: null });
  const notes = await ask("notes.list", { about });
  expect(notes).toMatchObject({ ok: [{ text: "Call today", canDelete: true }] });
  const id = readNotes(notes).ok[0].id;
  await assign("ana", [perth]);
  for (const [operation, input] of [
    ["list", {}],
    ["write", { text: "Too late" }],
    ["delete", { id }],
  ] as const)
    expect(await ask("notes." + operation, { about, ...input })).toEqual(
      await ask("notes." + operation, { about: { ...about, id: "missing" }, ...input }),
    );
  await assign("ana", [sydney]);
  expect(await ask("notes.list", { about })).toMatchObject({ ok: [{ text: "Call today" }] });
  expect(await ask("notes.delete", { about, id })).toEqual({ ok: null });
  expect(await ask("notes.list", { about })).toEqual({ ok: [] });
});

it("filters activity and staff names across a large set of scoped collections", async () => {
  const { desk, definition, ask, assign, signInAs } = await openDesk();
  const names = Array.from({ length: 26 }, (_, index) => `queue${index}`);
  const queue = {
    made: "records",
    fields: { subject: { kind: "text" }, branchId: { kind: "reference", to: "branches" } },
    staffScope: "branchId",
  } as const;
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      ...Object.fromEntries(names.map((name) => [name, queue])),
    },
    roles: {
      ...definition.roles,
      desk: { label: "Desk", can: ["activity.read"] },
      lead: { label: "Lead", can: names.map((name) => `${name}.edit` as const) },
    },
  });
  await assign("asha", [{ target: null, role: "lead" }]);
  await assign("ben", [{ target: "per", role: "lead" }]);
  await assign("ana", [{ target: "syd", role: "lead" }]);
  const add = async (collection: string, branchId: string, subject: string) => {
    const values = { branchId, subject };
    expect(await ask("records.create", { collection, id: "one", values })).toHaveProperty("ok");
  };
  await signInAs("asha");
  await add("queue0", "syd", "Design review");
  await add("queue25", "syd", "Design study");
  await signInAs("ben");
  await add("queue12", "per", "Design meeting");
  await signInAs("ana");
  expect(await ask("activity.people", {})).toMatchObject({ ok: [{ name: "Asha" }] });
  const query = { ...entries, search: "Design", limit: 1 };
  const first = await ask("activity.list", query);
  expect(first).toMatchObject({
    ok: { total: 2, items: [{ thing: { collection: "queue25", name: "Design study" } }] },
  });
  const { nextCursor } = readPage(first).ok;
  expect(await ask("activity.list", { ...query, cursor: nextCursor })).toMatchObject({
    ok: {
      total: 2,
      items: [{ thing: { collection: "queue0", name: "Design review" } }],
      nextCursor: null,
    },
  });
  expect(await ask("activity.list", { ...entries, search: "meeting" })).toMatchObject({
    ok: { total: 0, items: [] },
  });
  await assign("ana", [{ target: "per", role: "lead" }]);
  expect(await ask("activity.list", entries)).toMatchObject({
    ok: { total: 1, items: [{ thing: { collection: "queue12" } }] },
  });
  expect(await ask("activity.people", {})).toMatchObject({ ok: [{ name: "Ben" }] });
});
