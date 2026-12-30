import type { Needs } from "@repo/definition";
import { PressedBySchema } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import { answerRefusal, dispatcherOf } from "@repo/module/host";
import { Call, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

import { actionCaller, dataModule } from "../../src/runtime.ts";
import { asked, business, listing, openDesk, perth, sydney } from "../desk.ts";

const collection = "requests";
const art = { collection, id: "art" };
const approve = { collection, action: "approve", language: "en", input: {} };
const missing = { refused: { code: "not_found" } };
const changed = { refused: { code: "condition" } };

const readPress = Schema.decodeUnknownSync(
  Schema.Struct({
    pressedBy: PressedBySchema,
    input: Schema.Struct({ record: Schema.Struct({ id: Schema.String, version: Schema.String }) }),
  }),
);
type Press = ReturnType<typeof readPress>;

const { answer } = dispatcherOf([], dataModule.operations);
const reads = new Set(
  dataModule.operations?.filter((one) => one.about.reads).map((one) => one.name),
);
type Desk = Awaited<ReturnType<typeof openDesk>>["desk"];

function returnToRuntime(
  desk: Desk,
  { pressedBy, input }: Press,
  run: string | null = null,
  beforeDispatch?: () => Promise<void>,
) {
  const call = (name: string, values: Json) =>
    desk.during(
      Effect.andThen(
        beforeDispatch ? Effect.promise(beforeDispatch) : Effect.void,
        answer(name, values),
      ).pipe(
        Effect.provideServiceEffect(Call, actionCaller(name, reads.has(name))),
        Effect.catchTag("Refusal", answerRefusal),
      ),
      { ...business, pressedBy, run },
    );
  const update = {
    collection,
    id: input.record.id,
    change: "update",
    values: { approved: true },
    if: { version: input.record.version, approved: false },
  };
  const events = [{ event: "request.saved", values: {}, once: null }];
  const save = () => call("data.write", { changes: [update], events });
  const count = (name: string) =>
    call("data.count", { collection: name, language: null, where: {} });
  return { call, update, save, events, count };
}

async function reviewer(run?: (press: Press) => Promise<void>) {
  const received: string[] = [];
  const session = await openDesk(undefined, undefined, async (request) => {
    const press = readPress(await request.json());
    received.push(press.input.record.id);
    await run?.(press);
    return Response.json({ ok: { message: "Reviewed" } });
  });
  const { desk, ana, ask } = session;
  const open = async (id: string) =>
    (await desk.staff("records.open", { collection, id }, ana)).record;
  const { version } = await open("art");
  const submit = () => ask("records.run_action", { ...approve, id: "art", version });
  return { ...session, received, open, version, submit };
}

it("offers a button only where the same role grants read and every need and the row fits", async () => {
  const { ask, open, assign, admin } = await reviewer();
  expect(await ask("records.list", listing)).toMatchObject({
    ok: {
      total: 3,
      items: [
        { id: "music", actions: [] },
        { id: "dance", actions: [] },
        { id: "art", actions: ["approve"] },
      ],
    },
  });
  expect((await open("art")).actions).toEqual(["approve"]);
  expect((await open("dance")).actions).toEqual([]);
  expect((await open("music")).actions).toEqual([]);
  await admin("staff.save_role", {
    id: "both",
    label: "Both",
    can: ["requests.read", "requests.approve", "appointments.read"],
  });
  await assign("ana", [{ target: null, role: "both" }]);
  expect(await ask("records.open", { collection, id: "drama" })).toMatchObject({
    ok: { record: { actions: ["approve", "confirm"] } },
  });
});

it("refuses an absent version, a different branch and a false condition before the site sees a record", async () => {
  const { ask, open, received, submit, version } = await reviewer();
  const press = (id: string, seen?: string) =>
    ask("records.run_action", { ...approve, id, ...(seen && { version: seen }) });
  expect(await press("art")).toMatchObject(changed);
  expect(await press("dance", (await open("dance")).version)).toMatchObject(missing);
  expect(await press("music", (await open("music")).version)).toMatchObject(changed);
  expect(await press("drama", version)).toEqual(await press("missing", version));
  expect(
    await ask("records.run_action", { ...art, ...approve, action: "confirm", version }),
  ).toMatchObject(missing);
  expect(await submit()).toEqual({ ok: { message: "Reviewed" } });
  expect(received).toEqual(["art"]);
});

const races = ["revocation", "role change", "transfer", "approval"] as const;
async function interfere(
  { assign, admin, desk }: Awaited<ReturnType<typeof reviewer>>,
  race: (typeof races)[number],
) {
  if (race === "revocation") return assign("ana", [perth]);
  if (race === "role change")
    return admin("staff.save_role", { id: "manager", label: "Manager", can: ["requests.read"] });
  const values = race === "transfer" ? { branchId: "mel" } : { approved: true };
  await desk.write([{ ...art, change: "update", values, if: null }], business);
}

it.each(races)("checks for %s between confirmation and submission", async (race) => {
  const session = await reviewer();
  await interfere(session, race);
  expect(await session.submit()).toMatchObject(race === "approval" ? changed : missing);
  expect(session.received).toEqual([]);
});

it("keeps bulk approval eligibility and versions separate from edit access", async () => {
  const { ask, desk, ana, assign, received } = await reviewer();
  const { seen } = await desk.staff("records.list", listing, ana);
  assert.isNotNull(seen);
  const id = crypto.randomUUID();
  expect(
    await ask("records.run_action", approve, undefined, {
      id,
      selection: { list: asked, ids: ["art", "dance", "music"], seen },
    }),
  ).toMatchObject({ ok: { left: 3 } });
  await assign("ana", [sydney, { target: "per", role: "manager" }]);
  expect(
    await ask("records.run_action", approve, undefined, { id, selection: null }),
  ).toMatchObject({
    ok: { done: 1, left: 0, refused: [{ name: null }, { name: null }] },
  });
  expect(received).toEqual(["art"]);
});

it("cannot grant read in Perth and approve in Sydney to open a Sydney request", async () => {
  const { admin, assign, submit, received } = await reviewer();
  await admin("staff.save_role", { id: "approver", label: "Approver", can: ["requests.approve"] });
  await assign("ana", [{ target: "syd", role: "approver" }, perth]);
  expect(await submit()).toMatchObject(missing);
  expect(received).toEqual([]);
});

it("does not replace the displayed version when starting bulk approval", async () => {
  const { ask, desk, ana, received } = await reviewer();
  const { seen } = await desk.staff("records.list", listing, ana);
  assert.isNotNull(seen);
  desk.clock.now += 1000;
  await desk.write([{ ...art, change: "update", values: { seats: 3 }, if: null }], business);
  const id = crypto.randomUUID();
  await ask("records.run_action", approve, undefined, {
    id,
    selection: { list: asked, ids: ["art"], seen },
  });
  expect(
    await ask("records.run_action", approve, undefined, { id, selection: null }),
  ).toMatchObject({
    ok: { done: 0, left: 0, refused: [{ name: null }] },
  });
  expect(received).toEqual([]);
});

it("limits site.system reads to current grants and commits one approval with its receipt", async () => {
  const { ask, desk, submit, assign } = await reviewer(async (press) => {
    const { count, save } = returnToRuntime(desk, press);
    expect(await count(collection)).toEqual({ ok: 3 });
    expect(await count("appointments")).toEqual({ ok: 0 });
    await assign("ana", [sydney, { target: "per", role: "editor" }]);
    expect(await count("appointments")).toEqual({ ok: 1 });
    expect(await save()).toMatchObject({ ok: [{ approved: true }] });
    expect(await save()).toHaveProperty("refused");
  });
  expect(await submit()).toHaveProperty("ok");
  expect(await desk.get(collection, "art", {}, business)).toMatchObject({ approved: true });
  expect(await ask("records.open", art)).toMatchObject({
    ok: { record: { actions: [], values: { approved: true } } },
  });
  expect(await submit()).toMatchObject(changed);
  expect(await desk.count(collection, {}, business)).toBe(4);
  await assign("ana", []);
  await desk.settle();
  expect(desk.events).toMatchObject([{ name: "request.saved" }]);
});

it("refuses an unversioned patch, transfer and other targets even in a batch", async () => {
  const { desk, submit, assign } = await reviewer(async (press) => {
    const { call, update, events } = returnToRuntime(desk, press);
    await assign("ana", [{ target: null, role: "manager" }]);
    for (const changes of [
      [{ ...update, if: null }],
      [{ ...update, values: { branchId: "per" } }],
      [{ ...update, id: "dance" }],
      [update, { ...update, id: "dance" }],
      [{ change: "delete", ...art, if: update.if }],
      [
        {
          change: "update",
          collection: "notices",
          id: "reminder",
          values: { subject: "Moved" },
          if: null,
        },
      ],
    ])
      expect(await call("data.write", { changes, events })).toHaveProperty("refused");
  });
  expect(await submit()).toHaveProperty("ok");
  await desk.settle();
  expect(desk.events).toEqual([]);
  expect(await desk.get(collection, "art", {}, business)).toMatchObject({
    branchId: "syd",
    approved: false,
  });
  expect(await desk.get("notices", "reminder", {}, business)).toMatchObject({
    subject: "Reminder",
  });
});

for (const phase of ["while the handler waits", "when a workflow resumes"] as const) {
  it.each(races)(`rechecks read and write authority after %s ${phase}`, async (race) => {
    const check = async (press: Press, run: string | null) => {
      await interfere(session, race);
      const { desk } = session;
      const { count, save, call, events } = returnToRuntime(desk, press, run);
      const result = await count(collection);
      expect(result).toMatchObject(race === "approval" ? { ok: 3 } : missing);
      expect(JSON.stringify(result)).not.toContain("Melbourne");
      expect(await call("data.write", { changes: [], events })).toMatchObject(missing);
      expect(await save()).toMatchObject(missing);
    };
    const later: Press[] = [];
    const session = await reviewer(async (press) => {
      if (phase === "while the handler waits") await check(press, null);
      else later.push(structuredClone(press));
    });
    expect(await session.submit()).toHaveProperty("ok");
    if (phase === "when a workflow resumes") {
      const [press] = later;
      assert.isDefined(press);
      await check(press, "review/approve/1");
    }
    await session.desk.settle();
    expect(session.desk.events).toEqual([]);
    expect(await session.desk.get(collection, "art", {}, business)).toMatchObject({
      approved: race === "approval",
      branchId: race === "transfer" ? "mel" : "syd",
    });
  });
}

it("does not send a receipt for a patch that leaves the version reusable", async () => {
  const { desk, submit } = await reviewer(async (press) => {
    const { call, update, events } = returnToRuntime(desk, press);
    expect(
      await call("data.write", { changes: [{ ...update, values: {} }], events }),
    ).toHaveProperty("refused");
  });
  expect(await submit()).toHaveProperty("ok");
  await desk.settle();
  expect(desk.events).toEqual([]);
});

it("rechecks the assignment inside the approval transaction after authorizing the call", async () => {
  const { assign, desk, submit } = await reviewer(async (press) => {
    const { save } = returnToRuntime(desk, press, null, async () => {
      await assign("ana", [perth]);
    });
    expect(await save()).toMatchObject(missing);
  });
  expect(await submit()).toHaveProperty("ok");
  await desk.settle();
  expect(desk.events).toEqual([]);
  expect(await desk.get(collection, "art", {}, business)).toMatchObject({ approved: false });
});

it("carries the press through a second handler and a resumed conditional update", async () => {
  const pending: Press[] = [];
  const { submit, desk, signInAs } = await reviewer(async (press) => {
    pending.push(structuredClone(press));
  });
  expect(await submit()).toHaveProperty("ok");
  const [first] = pending;
  assert.isDefined(first);
  await desk.during(
    Site.use((site) => site.run("workflow:review", first.input)),
    {
      ...business,
      pressedBy: first.pressedBy,
      run: "review",
    },
  );
  const nested = pending[1];
  assert.isDefined(nested);
  await signInAs("ben");
  const { save, count } = returnToRuntime(desk, nested, "review/approve/1");
  expect(await count(collection)).toEqual({ ok: 3 });
  expect(await save()).toMatchObject({ ok: [{ id: "art", approved: true }] });
  await desk.settle();
  expect(desk.events).toMatchObject([{ name: "request.saved" }]);
});

it.each(["removed", "new condition"])(
  "checks the current action after a release with the same record version, %s",
  async (change) => {
    const pending: Press[] = [];
    const { submit, definition, desk, version } = await reviewer(async (press) => {
      pending.push(press);
    });
    expect(await submit()).toHaveProperty("ok");
    const [press] = pending;
    assert.isDefined(press);
    const actions =
      change === "removed"
        ? []
        : definition.handlers.actions.map((one) => ({
            ...one,
            when: { seats: 2 },
          }));
    await desk.release({ ...definition, handlers: { ...definition.handlers, actions } });
    expect(await returnToRuntime(desk, press, "review/approve/1").save()).toMatchObject(missing);
    expect(await desk.get(collection, "art", {}, business)).toMatchObject({
      version,
      approved: false,
    });
    await desk.settle();
    expect(desk.events).toEqual([]);
  },
);

it("can read after its own approval until the original assignment is revoked", async () => {
  const pending: Press[] = [];
  const { desk, submit, assign } = await reviewer(async (press) => {
    const { save, count } = returnToRuntime(desk, press);
    expect(await save()).toMatchObject({ ok: [{ approved: true }] });
    expect(await count("branches")).toEqual({ ok: 3 });
    pending.push(press);
  });
  expect(await submit()).toHaveProperty("ok");
  const [press] = pending;
  assert.isDefined(press);
  const { call, save } = returnToRuntime(desk, press, "review/read/1");
  const read = () =>
    call("data.get", {
      collection,
      by: { id: "art" },
      language: null,
      include: [],
      withPrivate: false,
    });
  expect(await read()).toMatchObject({ ok: { id: "art", approved: true } });
  expect(await save()).toMatchObject(missing);
  await assign("ana", [perth]);
  expect(await read()).toMatchObject(missing);
  await desk.settle();
  expect(desk.events).toMatchObject([{ name: "request.saved" }]);
});

async function noticeWorkflow() {
  const pending: Press[] = [];
  const { desk, ask, admin, definition } = await reviewer(async (press) => {
    pending.push(press);
  });
  const role = { id: "desk", label: "Desk" };
  await admin("staff.save_role", {
    ...role,
    can: ["notices.read", "requests.approve", "appointments.read"],
  });
  const notice = { collection: "notices", id: "reminder" };
  const release = (name: string, needs: Needs) =>
    desk.release({
      ...definition,
      handlers: {
        ...definition.handlers,
        actions: [
          { collection: notice.collection, name, label: "Schedule announcement", needs, input: {} },
        ],
      },
    });
  await release("announce", "requests.approve");
  expect(
    await ask("records.run_action", {
      ...notice,
      action: "announce",
      language: "en",
      input: {},
    }),
  ).toHaveProperty("ok");
  const [press] = pending;
  assert.isDefined(press);
  const { call } = returnToRuntime(desk, press, "announcement/publish/1");
  const resume = () =>
    call("data.write", {
      changes: [{ ...notice, change: "update", if: null, values: { subject: "Published" } }],
    });
  return { admin, role, release, resume, read: () => desk.get("notices", notice.id, {}, business) };
}

it("continues an unscoped workflow after renaming its button and losing an unrelated grant", async () => {
  const { release, resume, admin, role, read } = await noticeWorkflow();
  await release("publish", "requests.approve");
  await admin("staff.save_role", { ...role, can: ["notices.read", "requests.approve"] });
  expect(await resume()).toMatchObject({ ok: [{ subject: "Published" }] });
  expect(await read()).toMatchObject({ subject: "Published" });
});

it.each([
  { change: "lost read", button: "publish", needs: "requests.approve", can: ["requests.approve"] },
  { change: "lost approval", button: "publish", needs: "requests.approve", can: ["notices.read"] },
  { change: "relaxed needs", button: "announce", needs: "any staff", can: ["notices.read"] },
  {
    change: "stricter needs",
    button: "announce",
    needs: "notices.edit",
    can: ["notices.read", "requests.approve"],
  },
] as const)(
  "rechecks original and current permissions for unscoped work after $change",
  async ({ button, needs, can }) => {
    const { release, resume, admin, role, read } = await noticeWorkflow();
    await release(button, needs);
    await admin("staff.save_role", { ...role, can });
    expect(await resume()).toMatchObject({ refused: { code: "not_allowed" } });
    expect(await read()).toMatchObject({ subject: "Reminder" });
  },
);
