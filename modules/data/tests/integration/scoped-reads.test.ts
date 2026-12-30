import type { Json } from "@repo/definition/wire";
import { attentionModule, findModule } from "@repo/kernel";
import type { InputOf, OperationsOf } from "@repo/module/contract";
import type { Answer } from "@repo/module/host";
import { team } from "@repo/staff/contract";
import { answerStaff, readStaff, signInDeveloper, staffModule } from "@repo/staff/runtime";
import { watched } from "@repo/testing/watched-storage";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { assert, expect, it, onTestFinished } from "vitest";

import { dataModule } from "../../src/runtime.ts";
import { collection, creating, linkOf, openSite, siteOf, text } from "../site.ts";

const branchId = { kind: "reference", to: "branches" } as const;
const definition = siteOf(
  {
    branches: collection("records", { name: text }),
    requests: collection(
      "records",
      {
        subject: text,
        branchId,
        approved: { kind: "boolean", default: false, staff: "read" },
        note: { kind: "text", staff: "hidden" },
        link: { kind: "privateLink", path: "/request/$token" },
        seats: { kind: "number" },
        fee: { kind: "money", currency: "GBP" },
      },
      { staffScope: "branchId", todo: { approved: false } },
    ),
    appointments: collection("records", { branchId }, { staffScope: "branchId" }),
    notices: collection("records", { subject: text }),
  },
  {
    payments: { currencies: { GBP: "stripe" } },
    permissions: { "requests.approve": "Approve requests" },
    roles: {
      desk: { label: "Desk", can: ["notices.read"] },
      manager: { label: "Manager", can: ["requests.read", "requests.approve"] },
      reader: { label: "Reader", can: ["requests.read"] },
      editor: { label: "Editor", can: ["requests.edit", "appointments.read"] },
    },
  },
);
const sydney = { target: "syd", role: "manager" };
const perth = { target: "per", role: "reader" };
const asked = {
  collection: "requests",
  show: "all",
  search: null,
  where: {},
  orderBy: [],
} as const;
const listing = { ...asked, cursor: null, limit: 10, total: true };
const business = { staff: null };
const first = Date.parse("2027-01-01T00:00:00Z");

async function openDesk(storage?: Parameters<typeof openSite>[1]) {
  const desk = await openSite(definition, storage, [staffModule]);
  const modules = [
    dataModule,
    staffModule,
    findModule([dataModule]),
    attentionModule([dataModule]),
  ];
  const web = HttpRouter.toWebHandler(
    Layer.merge(
      HttpRouter.add("GET", "/developer", signInDeveloper),
      HttpRouter.add("POST", "/call", answerStaff(modules, Effect.succeed("test"))),
    ).pipe(Layer.provideMerge(Layer.succeedContext(desk.context))),
    { disableLogger: true },
  );
  onTestFinished(() => web.dispose());
  const serve = desk.serve(web.handler);
  const origin = "http://127.0.0.1";
  const session = await serve(new Request(origin + "/developer"), business);
  const cookie = session.headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");
  const request = (body: string, role?: string) =>
    new Request(origin + "/call", {
      method: "POST",
      headers: { Cookie: cookie, Origin: origin, ...(role && { "Pakshi-Role": role }) },
      body,
    });
  const ask = async (call: string, input: Json, role?: string) =>
    (await serve(request(JSON.stringify({ call, input }), role), business)).json<Answer>();
  const admin = desk.asking<OperationsOf<typeof team>>();
  const assign = async (
    id: string,
    assignments: InputOf<typeof team, "save_assignments">["assignments"],
  ) =>
    admin("staff.save_assignments", {
      id,
      directory: "branches",
      assignments,
      revision: (await admin("staff.assignments", { id })).revision,
    });
  const signInAs = async (id: string) => {
    await desk.rows("UPDATE staff_sessions SET userId = ?, forDeveloper = 0", id);
    const staff = await desk.during(readStaff(request("")), business);
    assert.isNotNull(staff);
    return { staff };
  };
  await desk.rows(`INSERT INTO staff_users (id, name, email, emailVerified, createdAt, updatedAt, role, getsEmails)
    VALUES ('asha', 'Asha', 'asha@example.com', 1, 0, 0, 'owner', 1),
           ('ana', 'Ana', 'ana@example.com', 1, 0, 0, 'desk', 1),
           ('ben', 'Ben', 'ben@example.com', 1, 0, 0, 'desk', 1)`);
  await desk.write(
    [
      creating("branches", { name: "Sydney" }, "syd"),
      creating("branches", { name: "Perth" }, "per"),
      creating("branches", { name: "Melbourne" }, "mel"),
      creating("notices", { subject: "Reminder" }, "reminder"),
    ],
    business,
  );
  for (const [id, branchId, subject, seats, approved] of [
    ["art", "syd", "Sydney art", 1, false],
    ["dance", "per", "Perth dance", 2, false],
    ["music", "syd", "Sydney music", 3, true],
    ["drama", "mel", "Melbourne drama", 4, false],
  ] as const) {
    const values = {
      subject,
      branchId,
      seats,
      approved,
      fee: { $money: [300, "GBP"] },
      note: "Private " + subject,
    };
    await desk.write([creating("requests", values, id)], business);
    desk.clock.now += 1000;
  }
  await desk.write([creating("appointments", { branchId: "per" }, "visit")], business);
  await assign("ana", [sydney, perth]);
  await assign("ben", [
    { target: "per", role: "editor" },
    { target: "mel", role: "reader" },
  ]);
  const ana = await signInAs("ana");
  return { desk, ask, signInAs, ana, assign, admin };
}

it("pages only the member's records and narrows a stale cursor after revocation", async () => {
  const { desk, ana, assign, ask } = await openDesk();
  expect(await ask("staff.me", {})).toMatchObject({ ok: { permissions: ["notices.read"] } });
  expect(await ask("records.list", listing)).toMatchObject({
    ok: { items: [{ id: "music" }, { id: "dance" }, { id: "art" }], total: 3 },
  });
  const one = { ...listing, limit: 1 };
  const page = await desk.staff("records.list", one, ana);
  expect(page).toMatchObject({ items: [{ id: "music" }], total: 3 });
  assert.isNotNull(page.nextCursor);
  expect(await ask("records.list", { ...listing, orderBy: [["createdAt", "asc"]] })).toMatchObject({
    ok: { items: [{ id: "art" }, { id: "dance" }, { id: "music" }] },
  });
  await assign("ana", [sydney]);
  expect(await ask("records.list", { ...one, cursor: page.nextCursor })).toMatchObject({
    ok: { items: [{ id: "art" }], total: 2, nextCursor: null },
  });
  expect(await ask("records.list", { ...listing, collection: "notices" })).toMatchObject({
    ok: { items: [{ id: "reminder" }] },
  });
});

it("requires an assignment for this collection even for the owner and denies unsupported calls", async () => {
  const { ask, signInAs, assign } = await openDesk();
  const denied = { refused: { code: "not_allowed" } };
  expect(await ask("records.list", { ...listing, collection: "appointments" })).toMatchObject(
    denied,
  );
  await signInAs("ben");
  expect(await ask("records.list", { ...listing, collection: "appointments" })).toMatchObject({
    ok: { items: [{ id: "visit" }] },
  });
  await signInAs("asha");
  expect(await ask("records.list", listing)).toMatchObject(denied);
  expect(
    await ask("staff.save_assignments", {
      id: "asha",
      directory: "branches",
      assignments: [sydney],
      revision: "old",
    }),
  ).toMatchObject({ refused: { code: "second_step" } });
  await assign("asha", [sydney, perth]);
  expect(await ask("records.list", listing, "reader")).toMatchObject({
    ok: { items: [{ id: "dance" }] },
  });
  expect(
    await ask("records.delete", { collection: "requests", id: "art", forever: false }),
  ).toMatchObject(denied);
  expect(await ask("records.export", asked)).toMatchObject(denied);
  expect(
    await ask(
      "staff.delete_view",
      { list: { operation: "records.list", collection: "requests" }, id: "queue" },
      "reader",
    ),
  ).toMatchObject(denied);
});

it("never grants site permissions or money visibility through a directory role", async () => {
  const { ask, assign } = await openDesk();
  await assign("ana", [{ target: "syd", role: "owner" }]);
  expect(await ask("staff.list", {})).toMatchObject({ refused: { code: "not_allowed" } });
  expect(await ask("records.open", { collection: "requests", id: "art" })).toMatchObject({
    ok: { record: { values: { fee: { $money: null } } } },
  });
  expect(await ask("records.list", { ...listing, collection: "branches" })).toMatchObject({
    refused: { code: "not_allowed" },
  });
});

it("makes inaccessible links indistinguishable from missing ones and scopes deleted records", async () => {
  const { ask, desk } = await openDesk();
  const open = (id: string) => ask("records.open", { collection: "requests", id });
  const dance = await open("dance");
  expect(dance).toMatchObject({
    ok: { record: { id: "dance", values: { subject: "Perth dance", fee: { $money: null } } } },
  });
  expect(dance).not.toHaveProperty("ok.record.values.note");
  const missing = await open("gone");
  expect(missing).toMatchObject({ refused: { code: "not_found" } });
  expect(await open("drama")).toEqual(missing);
  await desk.write(
    ["dance", "drama"].map((id) => ({
      change: "delete",
      collection: "requests",
      id,
      forever: false,
      if: null,
    })),
    business,
  );
  expect(await ask("records.list", { ...listing, show: "deleted" })).toMatchObject({
    ok: { items: [{ id: "dance" }], total: 1 },
  });
  expect(await open("drama")).toEqual(missing);
});

it("applies scope outside OR filters before projection, counts and sums", async () => {
  const { desk, ana } = await openDesk();
  const collection = "requests";
  const where = { or: [{ approved: false }, { branchId: "mel" }] };
  expect(await desk.count(collection, {}, business)).toBe(4);
  expect(await desk.count(collection, { where }, ana)).toBe(2);
  expect(await desk.list(collection, { where, select: ["subject"], total: true }, ana)).toEqual({
    items: [
      { id: "dance", subject: "Perth dance" },
      { id: "art", subject: "Sydney art" },
    ],
    total: 2,
    nextCursor: null,
  });
  expect(await desk.tally({ collection, by: ["approved"], sum: "seats" }, ana)).toEqual([
    { group: { approved: false }, count: 2, sum: 3 },
    { group: { approved: true }, count: 1, sum: 3 },
  ]);
});

it("does not accept a private link or copied grants as staff access", async () => {
  const { desk, ana } = await openDesk();
  const collection = "requests";
  expect(await desk.get(collection, "drama", {}, ana)).toBeNull();
  const record = await desk.get(collection, "drama", { withPrivate: true }, business);
  const { $link } = linkOf(record?.link);
  expect(await desk.get(collection, { link: $link.token }, {}, ana)).toBeNull();
  expect(
    await desk.call(
      "data.count",
      { collection, where: {}, language: null },
      {
        staff: null,
        pressedBy: {
          id: "ana",
          name: "Ana",
          press: "one",
          button: null,
          permissions: ["requests.read"],
          hasAuthenticator: false,
          passedSecondStep: false,
        },
      },
    ),
  ).toBe(0);
});

it("uses only live destinations even with an explicit All assignment", async () => {
  const { assign, desk, ask } = await openDesk();
  await assign("ana", [{ target: null, role: "reader" }]);
  expect(await ask("records.list", listing)).toMatchObject({ ok: { total: 4 } });
  await desk.rows("UPDATE records_branches SET deleted_at = 1 WHERE id = 'mel'");
  await desk.rows("DELETE FROM records_branches WHERE id = 'per'");
  expect(await ask("records.list", listing)).toMatchObject({
    ok: { items: [{ id: "music" }, { id: "art" }], total: 2 },
  });
});

it("applies the current assignments to a saved view", async () => {
  const { ask, assign } = await openDesk();
  const list = { operation: "records.list", collection: "requests" };
  const pending = { ...asked, where: { approved: false } };
  expect(
    await ask("staff.save_view", {
      list,
      id: "queue",
      name: "Pending",
      asked: pending,
      view: {},
      isCounted: true,
    }),
  ).toEqual({ ok: null });
  expect(await ask("staff.views", { list })).toMatchObject({
    ok: [{ asked: pending, problem: null }],
  });
  expect(await ask("records.list", { ...listing, ...pending })).toMatchObject({ ok: { total: 2 } });
  await assign("ana", [sydney]);
  expect(await ask("records.list", { ...listing, ...pending })).toMatchObject({
    ok: { items: [{ id: "art" }], total: 1 },
  });
  await assign("ana", []);
  expect(await ask("staff.views", { list })).toMatchObject({ refused: { code: "not_allowed" } });
});

it("omits unassigned matches in global and collection search", async () => {
  const { ask } = await openDesk();
  expect(await ask("find.everything", { words: "dance" })).toMatchObject({
    ok: expect.arrayContaining([
      expect.objectContaining({ items: [expect.objectContaining({ title: "Perth dance" })] }),
    ]),
  });
  expect(await ask("find.everything", { words: "drama" })).toMatchObject({
    ok: [
      { hasFailed: false, items: [] },
      { hasFailed: false, items: [] },
    ],
  });
  expect(await ask("records.list", { ...listing, search: "drama" })).toMatchObject({
    ok: { items: [], total: 0 },
  });
});

it("counts waiting records and dates only where the member can edit", async () => {
  const { ask, signInAs } = await openDesk();
  expect(await ask("attention.waiting", {})).toEqual({ ok: [] });
  await signInAs("ben");
  expect(await ask("attention.waiting", {})).toMatchObject({
    ok: [{ count: 1, oldest: first + 1000, newest: first + 1000 }],
  });
  expect(await ask("attention.list", {})).toMatchObject({ ok: [{ count: 1, at: first + 1000 }] });
});

it("keeps hidden fields and money out of scoped projections, filters and sums", async () => {
  const { desk, ana, ask } = await openDesk();
  const record = await desk.get("requests", "art", {}, ana);
  expect(record).toMatchObject({ subject: "Sydney art" });
  expect(record).not.toHaveProperty("note");
  expect(record).not.toHaveProperty("fee");
  await expect(desk.list("requests", { select: ["note"] }, ana)).rejects.toMatchObject({
    code: "invalid",
  });
  await expect(desk.tally({ collection: "requests", sum: "fee" }, ana)).rejects.toMatchObject({
    code: "invalid",
  });
  expect(await ask("records.list", { ...listing, orderBy: [["fee", "desc"]] })).toMatchObject({
    refused: { code: "not_allowed" },
  });
});

it("drops a role's old rights even when the request and assignment are unchanged", async () => {
  const { desk, ana, ask, admin } = await openDesk();
  await admin("staff.save_role", { id: "reader", label: "Reader", can: ["notices.read"] });
  expect(await desk.get("requests", "dance", {}, ana)).toBeNull();
  expect(await ask("records.list", listing)).toMatchObject({
    ok: { items: [{ id: "music" }, { id: "art" }], total: 2 },
  });
});

it("rechecks access after yielding between pieces of a search", async () => {
  let scanning = false;
  const { desk, ask } = await openDesk((storage) =>
    watched(storage, {
      after({ rowsRead }) {
        if (!scanning || rowsRead < 100) return;
        scanning = false;
        storage.sql.exec("DELETE FROM staff_assignments WHERE staff_id = 'ana' AND target = 'per'");
      },
    }),
  );
  await desk.rows(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 256)
    INSERT INTO records_requests (id, version, created_at, updated_at, "branch_id:reference:branches", "subject:text")
    SELECT printf('%04d', i), 'v', i, i, 'syd', 'Art' FROM n`);
  await desk.rows("UPDATE records_requests SET rowid = 21000 WHERE id = 'drama'");
  scanning = true;
  expect(await ask("records.list", { ...listing, search: "da" })).toMatchObject({
    ok: { items: [], total: 0 },
  });
  expect(scanning).toBe(false);
});

it("counts a small assigned branch without reading the larger branch", async () => {
  let reads = 0;
  const { desk, ana } = await openDesk((storage) =>
    watched(storage, {
      after({ rowsRead }) {
        reads += rowsRead;
      },
    }),
  );
  await desk.rows(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 4096)
    INSERT INTO records_requests (id, version, created_at, updated_at, "branch_id:reference:branches")
    SELECT printf('%04d', i), 'v', i, i, 'mel' FROM n`);
  reads = 0;
  expect(await desk.count("requests", {}, ana)).toBe(3);
  expect(reads).toBeGreaterThan(0);
  expect(reads).toBeLessThan(100);
});
