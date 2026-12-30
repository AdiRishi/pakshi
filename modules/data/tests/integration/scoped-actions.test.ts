import { PressedBySchema } from "@repo/definition/schema";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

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
