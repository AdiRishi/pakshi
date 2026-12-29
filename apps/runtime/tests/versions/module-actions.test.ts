import { siteObjectName, staffCallPath, whichReleasePath } from "@repo/definition/hosting";
import { addRelease } from "@repo/kernel";
import { Database } from "@repo/module/runtime";
import { createBrowserClient, createStaffClient } from "@repo/staff-client";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import {
  activateRelease,
  askAsSite,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  type Studio,
  withApp,
} from "../support/studio.ts";

const page = "kiln-equipment/pickups";
const collect = "kiln-equipment.collect";
const aya = { reference: "Aya" };
const lee = { reference: "Lee" };
const permissions = { [collect]: "Hand over equipment", "kiln-equipment.edit": "Correct a pickup" };
const equipment = { id: "kiln-equipment", package: "@kiln/equipment", options: {}, permissions };
const school = siteOf({
  modules: { equipment, lessons: { id: "kiln-lessons", package: "@kiln/lessons", options: {} } },
  roles: {
    tutor: { label: "Tutor", can: ["people.read", collect] },
    observer: { label: "Observer", can: ["people.read"] },
  },
  payments: { currencies: { GBP: "stripe" } },
  handlers: {
    events: [],
    jobs: [],
    actions: [],
    workflows: [],
    reports: [],
    pages: [
      { name: page, label: "Pickups", needs: "people.read" },
      { name: "kiln-equipment/desk", label: "Desk", needs: "people.read" },
      { name: "kiln-equipment/refunds", label: "Refunds", needs: "payments.refund" },
      { name: "kiln-lessons/roll", label: "Roll", needs: "people.read" },
      { name: "office", label: "Office", needs: "people.read" },
    ],
  },
});
const pending = (client: Pick<Studio, "pageQuery">) =>
  client.pageQuery(page, "kiln-equipment.pending", {});

it("records a handover from an independent staff app under the tutor's name", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  expect((await owner.call("staff.roles", {})).permissions).toEqual(
    expect.arrayContaining([
      { name: collect, label: "Hand over equipment", comesWith: [] },
      { name: "kiln-equipment.edit", label: "Correct a pickup", comesWith: [] },
    ]),
  );
  const session = await openAsColleague(owner, "Tom", "tutor");
  vi.stubGlobal("fetch", session.send);
  onTestFinished(() => void vi.unstubAllGlobals());
  const tutor = createBrowserClient();
  const review = await tutor.reviewModuleAction(page, collect, aya);
  expect(review).toMatchObject({ label: "Hand over equipment", input: aya });
  expect(await pending(tutor)).toEqual([aya, lee]);
  expect(await tutor.confirmModuleAction(review)).toEqual({ by: "Tom", actor: "staff" });
  expect(await pending(tutor)).toEqual([lee]);
  const log = await owner.call("activity.list", { search: null, cursor: null });
  expect(log.items.filter(({ operation }) => operation === collect)).toMatchObject([
    { by: { name: "Tom" }, says: 'Ran "Hand over equipment"', hasFailed: false },
  ]);
});

const forbidden = { code: "not_allowed" };
const stale = { code: "condition" };

it("keeps writes out of page queries, direct staff calls, site code and unrelated pages", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  await expect(owner.pageQuery(page, collect, aya)).rejects.toMatchObject(forbidden);
  const direct = await owner.send(staffCallPath, {
    method: "POST",
    body: JSON.stringify({ call: collect, input: aya }),
  });
  expect(await direct.json()).toMatchObject({ refused: forbidden });
  expect(await (await askAsSite(collect, aya, null)).json()).toMatchObject({
    refused: { code: "invalid" },
  });
  await expect(owner.reviewModuleAction("kiln-lessons/roll", collect, aya)).rejects.toMatchObject(
    forbidden,
  );
  await expect(owner.reviewModuleAction("office", collect, aya)).rejects.toMatchObject(forbidden);
  await expect(owner.reviewModuleAction(page, "staff.save_role", {})).rejects.toMatchObject(
    forbidden,
  );
  await expect(owner.reviewModuleAction(page, "kiln-equipment.pending", {})).rejects.toMatchObject(
    forbidden,
  );
  await expect(owner.reviewModuleAction(page, collect, { reference: 2 })).rejects.toMatchObject({
    code: "invalid",
  });
  expect(await pending(owner)).toEqual([aya, lee]);
});

it("checks the current page and operation grants for a tutor, an observer and a role preview", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  const tutor = await openAsColleague(owner, "Tom", "tutor");
  const observer = await openAsColleague(owner, "Olive", "observer");
  const preview = createStaffClient({ send: owner.send, asRole: () => "tutor" });
  await expect(preview.reviewModuleAction(page, collect, aya)).rejects.toMatchObject(forbidden);
  await expect(observer.reviewModuleAction(page, collect, aya)).rejects.toMatchObject(forbidden);
  await expect(
    tutor.reviewModuleAction("kiln-equipment/refunds", collect, aya),
  ).rejects.toMatchObject(forbidden);
  const review = await tutor.reviewModuleAction(page, collect, aya);
  const admin = await withApp(owner);
  await admin.call("staff.save_role", { id: "tutor", label: "Tutor", can: ["people.read"] });
  await expect(tutor.confirmModuleAction(review)).rejects.toMatchObject(forbidden);
  await admin.call("staff.save_role", { id: "tutor", label: "Tutor", can: [collect] });
  await expect(tutor.confirmModuleAction(review)).rejects.toMatchObject(forbidden);
  expect(await pending(observer)).toEqual([aya, lee]);
});

it("confirms the reviewed ticket once, on the same page and by the same staff member", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  const tutor = await openAsColleague(owner, "Tom", "tutor");
  const review = await tutor.reviewModuleAction(page, collect, aya);
  await expect(owner.confirmModuleAction(review)).rejects.toMatchObject(stale);
  await expect(tutor.confirmModuleAction({ ...review, input: lee })).rejects.toMatchObject(stale);
  await expect(
    tutor.confirmModuleAction({ ...review, page: "kiln-equipment/desk" }),
  ).rejects.toMatchObject(stale);
  await expect(
    tutor.confirmModuleAction({ ...review, label: "Check a serial number" }),
  ).rejects.toMatchObject(stale);
  await expect(
    tutor.confirmModuleAction({ ...review, call: "kiln-equipment.collect_and_notify" }),
  ).rejects.toMatchObject(stale);
  await tutor.confirmModuleAction(review);
  const correction = await owner.reviewModuleAction(page, "kiln-equipment.reopen", aya);
  await expect(
    owner.confirmModuleAction({ ...correction, call: collect, label: "Hand over equipment" }),
  ).rejects.toMatchObject(stale);
  await owner.confirmModuleAction(correction);
  await expect(tutor.confirmModuleAction(review)).rejects.toMatchObject(stale);
  expect(await pending(owner)).toEqual([aya, lee]);
});

it("honours the page's second step and returns the module's refusal when a colleague was first", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  const admin = await withApp(owner);
  const tutor = await openAsColleague(owner, "Tom", "tutor");
  const review = await tutor.reviewModuleAction(page, collect, aya);
  const handover = await admin.reviewModuleAction("kiln-equipment/refunds", collect, aya);
  await expect(owner.confirmModuleAction(handover)).rejects.toMatchObject({ code: "second_step" });
  expect(await pending(tutor)).toEqual([aya, lee]);
  await admin.confirmModuleAction(handover);
  await expect(tutor.confirmModuleAction(review)).rejects.toMatchObject({
    code: "condition",
    message: "Already collected.",
  });
  expect(await pending(tutor)).toEqual([lee]);
});

it("discards a review when a different release takes over", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  const review = await owner.reviewModuleAction(page, collect, aya);
  await openSite({ ...school, name: "New school" });
  await expect(owner.confirmModuleAction(review)).rejects.toMatchObject(stale);
  expect(await pending(owner)).toEqual([aya, lee]);
});

it("refuses an installed operation without a declared grant even when no role asks for it", async () => {
  const missing = siteOf({ modules: { equipment: { ...equipment, permissions: {} } } });
  await expect(openSite(missing)).rejects.toThrow(/kiln-equipment.collect/u);
});

it("discards a review when another Runtime starts serving the same release", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  const review = await owner.reviewModuleAction(page, collect, aya);
  const { post } = await openDeployer();
  expect((await post("/deploy/runtime", JSON.stringify({ to: "next" }))).status).toBe(200);
  await expect(owner.confirmModuleAction(review)).rejects.toMatchObject(stale);
  expect(await pending(owner)).toEqual([aya, lee]);
});

it("keeps a stored release readable on a newer Runtime without giving its owner new actions", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  const earlier = siteOf({
    modules: { equipment: { id: "kiln-equipment", package: "@kiln/equipment", options: {} } },
    handlers: {
      ...school.handlers,
      pages: [{ name: page, label: "Pickups", needs: "people.read" }],
    },
  });
  // The previous package prepared this release before it offered the handover action.
  const release = await runInDurableObject(env.OBJECT.getByName(siteObjectName), (_, { storage }) =>
    Effect.runSync(addRelease(earlier).pipe(Effect.provide(Database.layer(storage)))),
  );
  await activateRelease(release);
  const { post } = await openDeployer();
  expect((await post("/deploy/runtime", JSON.stringify({ to: "next" }))).status).toBe(200);
  expect(await (await onSite(whichReleasePath)).json()).toEqual({ release });
  expect((await owner.call("staff.me", {})).permissions).not.toContain(collect);
  expect(await pending(owner)).toEqual([aya, lee]);
  await expect(owner.reviewModuleAction(page, collect, aya)).rejects.toMatchObject(forbidden);
});

it("records the staff member when a waiting action refuses after saving a handover", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  const tutor = await openAsColleague(owner, "Tom", "tutor");
  const call = "kiln-equipment.collect_and_notify";
  const review = await tutor.reviewModuleAction(page, call, aya);
  await expect(tutor.confirmModuleAction(review)).rejects.toMatchObject({ code: "condition" });
  expect(await pending(owner)).toEqual([lee]);
  const log = await owner.call("activity.list", { search: null, cursor: null });
  expect(log.items.filter(({ operation }) => operation === call)).toMatchObject([
    { by: { name: "Tom" }, hasFailed: true },
  ]);
});
