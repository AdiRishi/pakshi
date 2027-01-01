import { accessModule } from "@repo/access/runtime";
import { accountsModule } from "@repo/accounts/runtime";
import type { SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { activityModule, attentionModule, findModule, notesModule } from "@repo/kernel";
import type { InputOf, ManyAsked, OperationsOf } from "@repo/module/contract";
import type { Answer } from "@repo/module/host";
import type { ServicesOf } from "@repo/module/runtime";
import { team } from "@repo/staff/contract";
import { answerStaff, readStaff, signInDeveloper, staffModule } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";
import { assert, onTestFinished } from "vitest";

import { dataModule, prepareAudience } from "../src/runtime.ts";
import { collection, creating, openSite, siteOf, text } from "./site.ts";

export const selectAudience = (name: string, input: Json) =>
  Effect.flatMap(prepareAudience(name, input, Effect.void), ({ select }) => select);

const branchId = { kind: "reference", to: "branches" } as const;
const definition = siteOf(
  {
    branches: collection("records", { name: text }),
    requests: collection(
      "records",
      {
        subject: text,
        branchId,
        noticeId: { kind: "reference", to: "notices", optional: true, whenDeleted: "delete" },
        approved: { kind: "boolean", default: false, staff: "read" },
        note: { kind: "text", staff: "hidden", optional: true },
        link: { kind: "privateLink", path: "/request/$token" },
        photo: { kind: "image", optional: true },
        seats: { kind: "number" },
        fee: { kind: "money", currency: "GBP", optional: true },
      },
      { staffScope: "branchId", unique: [["subject"]], todo: { approved: false } },
    ),
    appointments: collection("records", { branchId }, { staffScope: "branchId" }),
    notices: collection("records", { subject: text }),
  },
  {
    events: { "request.saved": { fields: {} } },
    handlers: {
      events: [{ event: "request.saved", name: "Notify" }],
      jobs: [],
      actions: [
        {
          collection: "requests",
          name: "approve",
          label: "Approve",
          needs: "requests.approve",
          when: { approved: false },
          input: {},
        },
        {
          collection: "requests",
          name: "confirm",
          label: "Confirm",
          needs: ["requests.approve", "appointments.read"],
          input: {},
        },
      ],
      reports: [],
      workflows: [],
    },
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
export const sydney = { target: "syd", role: "manager" };
export const perth = { target: "per", role: "reader" };
export const asked = {
  collection: "requests",
  show: "all",
  search: null,
  where: {},
  orderBy: [],
} as const;
export const listing = { ...asked, cursor: null, limit: 10, total: true };
export const business = { staff: null };
export const first = Date.parse("2027-01-01T00:00:00Z");

export function withoutScope(site: SiteDefinition) {
  const collections = Object.fromEntries(
    Object.entries(site.collections).map(([name, collection]) => [
      name,
      Struct.omit(collection, ["staffScope"]),
    ]),
  );
  return { ...site, collections };
}

export async function openDesk(
  storage?: Parameters<typeof openSite>[1],
  duringCheck?: () => Promise<void>,
  handle?: (request: Request) => Promise<Response>,
) {
  const desk = await openSite(
    duringCheck
      ? { ...definition, handlers: { ...definition.handlers, checks: ["requests"] } }
      : definition,
    storage,
    [staffModule],
    {
      site: {
        send: async (request) => {
          if (handle) return handle(request);
          await duringCheck?.();
          return Response.json({ ok: [null] });
        },
      },
    },
  );
  const modules = [
    accountsModule,
    accessModule,
    dataModule,
    staffModule,
    activityModule,
    notesModule([dataModule]),
    findModule([dataModule]),
    attentionModule([dataModule]),
  ];
  const web = HttpRouter.toWebHandler(
    Layer.merge(
      HttpRouter.add("GET", "/developer", signInDeveloper),
      HttpRouter.add(
        "POST",
        "/call",
        answerStaff<ServicesOf<(typeof modules)[number]>, never, never>(
          modules,
          Effect.succeed("test"),
          Effect.succeed(() => "test"),
          Effect.succeed(null),
        ),
      ),
    ).pipe(Layer.provideMerge(Layer.succeedContext(desk.context))),
    { disableLogger: true },
  );
  onTestFinished(() => web.dispose());
  const serve = desk.serve(web.handler);
  const origin = "http://127.0.0.1";
  const developerSession = async () => {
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
    const ask = async (call: string, input: Json, role?: string, many?: ManyAsked) =>
      (await serve(request(JSON.stringify({ call, input, many }), role), business)).json<Answer>();
    return { ask, request };
  };
  const { ask, request } = await developerSession();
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
  const addLessons = (count: number) =>
    desk.rows(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < ?)
      INSERT INTO records_requests (id, version, created_at, updated_at, "branch_id:reference:branches", "subject:text")
      SELECT printf('%04d', i), 'v', i, i, 'syd', printf('Lesson %04d', i) FROM n`,
      count,
    );
  const ana = await signInAs("ana");
  return { desk, ask, developerSession, signInAs, ana, assign, admin, definition, addLessons };
}
