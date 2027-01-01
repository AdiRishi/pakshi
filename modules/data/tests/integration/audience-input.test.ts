import type { Handlers } from "@repo/definition";
import { PressedBySchema } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import { watched } from "@repo/testing/watched-storage";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

import { answerSelection } from "../../src/runtime.ts";
import { business, openDesk, selectAudience, perth, sydney } from "../desk.ts";
import { collection, creating } from "../site.ts";

type Audience = NonNullable<Handlers["audiences"]>[number];
const notices = {
  name: "notices",
  label: "Notices",
  needs: "requests.approve",
  kind: "collection",
  collection: "requests",
  to: "contact",
  input: {},
} as const satisfies Audience;
const readers = {
  name: "readers",
  label: "Readers",
  needs: "any staff",
  kind: "custom",
  input: {},
} as const satisfies Audience;
const message = Schema.decodeUnknownSync(Schema.Struct({ pressedBy: PressedBySchema }));
const denied = { code: "not_allowed" };
const invalid = { code: "invalid" };

async function school(audience: Audience, storage?: Parameters<typeof openDesk>[0]) {
  const opened: Json[] = [];
  let beforeOpen: (() => Promise<void>) | undefined;
  let reply: Json = audience.kind === "custom" ? { recipients: [] } : { where: {} };
  const session = await openDesk(storage, undefined, async (request) => {
    await beforeOpen?.();
    const { pressedBy } = message(await request.json());
    const { ok } = await desk.during(
      answerSelection("audience.open", `audience:${audience.name}`),
      { ...business, pressedBy },
    );
    opened.push(ok);
    return Response.json({ ok: reply });
  });
  const { desk, definition, signInAs } = session;
  const requests = definition.collections["requests"];
  assert.isDefined(requests);
  const address = { kind: "text", format: "email", optional: true } as const;
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      requests: {
        ...requests,
        fields: {
          ...requests.fields,
          backup: address,
          contact: { ...address, renamedFrom: "guestEmail" },
        },
      },
      bookings: collection("records", { buyerId: { kind: "account" } }, { owned: true }),
    },
    handlers: { ...definition.handlers, audiences: [audience] },
  });
  const ana = await signInAs("ana");
  const select = (input: Json = {}, caller = ana) =>
    desk.during(selectAudience(audience.name, input), caller);
  return {
    ...session,
    ana,
    select,
    opened,
    beforeOpen: (run: () => Promise<void>) => {
      beforeOpen = run;
    },
    answer: (value: Json) => {
      reply = value;
    },
  };
}

it("fills and validates the custom selector input before opening it to the site", async () => {
  const { opened, select, answer } = await school({
    ...readers,
    needs: "notices.read",
    input: {
      noticeId: { kind: "reference", to: "notices" },
      count: { kind: "number", min: 1, default: 2 },
      note: { kind: "text", optional: true },
    },
  });
  for (const given of [
    null,
    [],
    "abc",
    {},
    { noticeId: "reminder", count: "one" },
    { noticeId: "reminder", extra: 3 },
  ])
    await expect(select(given)).rejects.toMatchObject(invalid);
  await expect(select({ noticeId: "reminder", count: 0 })).rejects.toMatchObject({
    code: "out_of_range",
  });
  await expect(select({ noticeId: "missing" })).rejects.toMatchObject(denied);
  expect(opened).toEqual([]);
  const recipients = [{ email: "guest@example.com" }, { accountId: "buyer" }];
  answer({ recipients });
  await expect(select({ noticeId: "reminder" })).resolves.toEqual({ kind: "custom", recipients });
  expect(opened).toEqual([
    { email: "ana@example.com", input: { noticeId: "reminder", count: 2, note: null } },
  ]);
});

it("rejects a broken default before site code runs", async () => {
  const { opened, select } = await school({
    ...readers,
    input: { seats: { kind: "number", min: 1, default: 0 } },
  });
  await expect(select()).rejects.toMatchObject({ code: "out_of_range" });
  expect(opened).toEqual([]);
});

it("checks every nested record against the audience grant on its own target", async () => {
  const { desk, select, opened } = await school({
    ...notices,
    input: {
      group: { kind: "group", fields: { ids: { kind: "reference", to: "requests", many: true } } },
    },
  });
  await desk.rows(
    "UPDATE records_requests SET held_until = 1, held_by = 'order', payment_id = 'one' WHERE id = 'music'",
  );
  for (const id of ["dance", "music", "missing", "drama"])
    await expect(select({ group: { ids: ["art", id] } })).rejects.toMatchObject(denied);
  expect(opened).toEqual([]);
  await expect(select({ group: { ids: ["art"] } })).resolves.toMatchObject({
    rows: [{ source: { id: "art" } }],
  });
});

it("checks the selected directory target before calling the collection filter", async () => {
  const { select, opened } = await school({
    ...notices,
    input: { branchId: { kind: "reference", to: "branches" } },
  });
  for (const branchId of ["per", "mel", "missing"])
    await expect(select({ branchId })).rejects.toMatchObject(denied);
  expect(opened).toEqual([]);
  await expect(select({ branchId: "syd" })).resolves.toMatchObject({
    rows: [{ source: { id: "music" } }, { source: { id: "art" } }],
  });
});

it("requires site-wide grants to run a custom callback even with a qualifying assignment", async () => {
  const { select, opened } = await school({ ...readers, needs: "requests.approve" });
  await expect(select()).rejects.toMatchObject(denied);
  expect(opened).toEqual([]);
});

it("refuses split grants before disclosing input to a collection filter", async () => {
  const { admin, assign, signInAs, select, opened } = await school(notices);
  await admin("staff.save_role", {
    id: "coordinator",
    label: "Coordinator",
    can: ["requests.approve"],
  });
  await assign("ana", [{ ...sydney, role: "coordinator" }, perth]);
  await expect(select({}, await signInAs("ana"))).rejects.toMatchObject(denied);
  expect(opened).toEqual([]);
});

it("requires read on an unscoped input even if the named callback is available", async () => {
  const { desk, select, opened } = await school({
    ...readers,
    input: { bookingId: { kind: "reference", to: "bookings" } },
  });
  const buyerId = await desk.account("buyer");
  await desk.write([creating("bookings", { accountId: buyerId, buyerId }, "booking")], business);
  await expect(select({ bookingId: "booking" })).rejects.toMatchObject(denied);
  expect(opened).toEqual([]);
});

it("checks an account input for permission and existence before sending it to the site", async () => {
  const { desk, signInAs, select, opened } = await school({
    ...readers,
    input: { buyerId: { kind: "account" } },
  });
  const buyerId = await desk.account("buyer");
  await expect(select({ buyerId })).rejects.toMatchObject(denied);
  const owner = await signInAs("asha");
  await expect(select({ buyerId: "missing" }, owner)).rejects.toMatchObject(denied);
  expect(opened).toEqual([]);
  await expect(select({ buyerId }, owner)).resolves.toEqual({ kind: "custom", recipients: [] });
});

it("uses the declared address and its storage key even when another address is available", async () => {
  const { desk, answer, select } = await school(notices);
  await desk.rows(
    `UPDATE records_requests SET "backup:text"='other@example.com', "guest_email:text"=CASE WHEN id='art' THEN 'guest@example.com' END`,
  );
  answer({ where: { approved: false } });
  await expect(select()).resolves.toMatchObject({ rows: [{ source: { id: "art" } }] });
  answer({ where: {} });
  await expect(select()).resolves.toEqual({
    kind: "collection",
    to: "email",
    rows: [
      { value: null, source: { collection: "requests", id: "music", field: "guest_email:text" } },
      {
        value: "guest@example.com",
        source: { collection: "requests", id: "art", field: "guest_email:text" },
      },
    ],
  });
});

it.each(["buyerId", "accountId"])("projects %s without looking up an address", async (to) => {
  const { desk, signInAs, select } = await school({
    ...notices,
    collection: "bookings",
    needs: "any staff",
    to,
  });
  const buyerId = await desk.account("buyer");
  const accountId = await desk.account("attendee");
  await desk.write([creating("bookings", { accountId, buyerId }, "booking")], business);
  await expect(select({}, await signInAs("asha"))).resolves.toEqual({
    kind: "collection",
    to: "accountId",
    rows: [
      {
        value: to === "buyerId" ? buyerId : accountId,
        source: {
          collection: "bookings",
          id: "booking",
          field: to === "buyerId" ? "buyer_id:account" : "accountId",
        },
      },
    ],
  });
});

it("follows all collection pages without a 1,000 row cutoff", async () => {
  const { addLessons, select } = await school(notices);
  await addLessons(999);
  const result = await select();
  assert(result.kind === "collection");
  expect(result.rows).toHaveLength(1001);
  expect(result.rows.at(-1)?.source.id).toBe("0001");
});

it("discards earlier pages when the source assignment is revoked during paging", async () => {
  let reading = false;
  const { addLessons, select } = await school(notices, (storage) =>
    watched(storage, {
      after({ rowsRead }) {
        if (!reading || rowsRead < 100) return;
        reading = false;
        storage.sql.exec("DELETE FROM staff_assignments WHERE staff_id = 'ana' AND target = 'syd'");
      },
    }),
  );
  await addLessons(250);
  reading = true;
  await expect(select()).rejects.toMatchObject(denied);
  expect(reading).toBe(false);
});

it("fails closed on a malformed or mixed custom answer", async () => {
  const { select, answer } = await school(readers);
  for (const value of [{ where: {} }, { recipients: null }, { recipients: [], where: {} }]) {
    answer(value);
    await expect(select()).rejects.toMatchObject(invalid);
  }
});

it("refuses a missing, malformed or private filter instead of selecting everyone", async () => {
  const { select, answer } = await school({ ...notices, needs: "any staff" });
  for (const value of [
    { recipients: [] },
    { where: null },
    { where: { note: "private" } },
    { where: {}, to: "backup" },
  ]) {
    answer(value);
    await expect(select()).rejects.toMatchObject(invalid);
  }
});

it("withholds a reference that has left the member's branch before the site opens the input", async () => {
  const { beforeOpen, desk, opened, select } = await school({
    ...readers,
    input: { requestId: { kind: "reference", to: "requests" } },
  });
  beforeOpen(async () => {
    await desk.rows(
      `UPDATE records_requests SET "branch_id:reference:branches" = 'mel' WHERE id = 'art'`,
    );
  });
  await expect(select({ requestId: "art" })).rejects.toMatchObject({ _tag: "SiteFailed" });
  expect(opened).toEqual([]);
});

it("does not save a new file while reading an audience input", async () => {
  const { desk, ana, opened } = await school({ ...readers, input: { document: { kind: "file" } } });
  await expect(
    desk.during(selectAudience("readers", { document: { $file: 0 } }), {
      ...ana,
      files: [new File(["example"], "example.txt", { type: "text/plain" })],
    }),
  ).rejects.toMatchObject(invalid);
  expect(opened).toEqual([]);
});

it("checks references in a default block inside an omitted group", async () => {
  const attrs = {
    id: "one",
    block: "invitation",
    values: { "request_id:reference:requests": "drama" },
  };
  const document = { type: "doc", content: [{ type: "block", attrs }] };
  const { select, opened, ask, admin } = await school({
    ...readers,
    input: {
      details: {
        kind: "group",
        fields: {
          invitation: {
            kind: "richText",
            blocks: { invitation: { requestId: { kind: "reference", to: "requests" } } },
            default: { $text: { document, plain: "" } },
          },
        },
      },
    },
  });
  await expect(select()).rejects.toMatchObject(denied);
  expect(opened).toEqual([]);
  await admin("staff.save_role", { id: "desk", label: "Desk", can: ["settings.edit"] });
  expect(await ask("studio.open", {})).toMatchObject({ ok: { audiences: [] } });
});

it("requires a named custom grant on the same assignment as the selected record", async () => {
  const { admin, signInAs, select, opened } = await school({
    ...readers,
    needs: "requests.approve",
    input: { requestId: { kind: "reference", to: "requests" } },
  });
  await admin("staff.save_role", { id: "desk", label: "Desk", can: ["requests.approve"] });
  const ana = await signInAs("ana");
  await expect(select({ requestId: "dance" }, ana)).rejects.toMatchObject(denied);
  expect(opened).toEqual([]);
  await expect(select({ requestId: "art" }, ana)).resolves.toEqual({
    kind: "custom",
    recipients: [],
  });
});

it("offers only declared inputs and their jointly authorized choices, even in a group", async () => {
  const input = {
    choice: {
      kind: "group",
      fields: {
        branch: { kind: "reference", to: "branches" },
        request: { kind: "reference", to: "requests" },
      },
    },
  } as const;
  const { ask, admin, assign } = await school({ ...notices, input });
  const choices = (to: string) =>
    ask("studio.audience_choices", { audience: "notices", to, language: "en", search: null });
  expect(await ask("studio.open", {})).toMatchObject({ ok: { audiences: [] } });
  await admin("staff.save_role", {
    id: "desk",
    label: "Desk",
    can: ["settings.edit", "notices.read"],
  });
  expect(await ask("studio.open", {})).toMatchObject({
    ok: { audiences: [{ name: "notices", label: "Notices", input }] },
  });
  expect(await choices("branches")).toEqual({ ok: [{ id: "syd", title: "Sydney" }] });
  expect(await choices("requests")).toEqual({
    ok: [
      { id: "music", title: "Sydney music" },
      { id: "art", title: "Sydney art" },
    ],
  });
  expect(await choices("notices")).toMatchObject({ refused: denied });
  await admin("staff.save_role", {
    id: "coordinator",
    label: "Coordinator",
    can: ["requests.approve"],
  });
  await assign("ana", [{ ...sydney, role: "coordinator" }, perth]);
  expect(await ask("studio.open", {})).toMatchObject({ ok: { audiences: [] } });
  expect(await choices("branches")).toMatchObject({ refused: denied });
});

it("withholds an audience with a private nested default even from an authorized sender", async () => {
  const { ask, admin } = await school({
    ...readers,
    input: {
      details: {
        kind: "group",
        fields: { code: { kind: "text", private: true, default: "secret" } },
      },
    },
  });
  await admin("staff.save_role", { id: "desk", label: "Desk", can: ["settings.edit"] });
  expect(await ask("studio.open", {})).toMatchObject({ ok: { audiences: [] } });
});

it("withholds choices if access changes before the browser receives the titles", async () => {
  let picking = false;
  const { ask, admin, addLessons } = await school(
    { ...notices, input: { request: { kind: "reference", to: "requests" } } },
    (storage) =>
      watched(storage, {
        after({ rowsRead }) {
          if (!picking || rowsRead < 50) return;
          picking = false;
          storage.sql.exec("UPDATE staff_setup SET access_revision = 'revoked'");
          storage.sql.exec(
            "DELETE FROM staff_assignments WHERE staff_id = 'ana' AND target = 'syd'",
          );
        },
      }),
  );
  await admin("staff.save_role", { id: "desk", label: "Desk", can: ["settings.edit"] });
  await addLessons(60);
  picking = true;
  expect(
    await ask("studio.audience_choices", {
      audience: "notices",
      to: "requests",
      language: "en",
      search: null,
    }),
  ).toMatchObject({ refused: { code: "condition" } });
});
