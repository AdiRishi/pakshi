import { whichReleasePath } from "@repo/definition/hosting";
import { assert, expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  activateRelease,
  advanceTo,
  askAsSite,
  onSite,
  openAsOwner,
  openSite,
  settle,
  siteOf,
  studioAddress,
  withApp,
} from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const branches = { made: "records", fields: { name: { kind: "text" } } } as const;
const requests = {
  made: "records",
  fields: { branchId: { kind: "reference", to: "branches" } },
} as const;
const scoped = siteOf({
  collections: { branches, requests: { ...requests, staffScope: "branchId" } },
});

const ordinary = siteOf({ collections: { branches, requests }, format: 5 });
const request = { collection: "requests", id: "one" };
const press = {
  id: "olga",
  name: "Olga",
  press: "1",
  button: "Read requests",
  permissions: [],
  hasAuthenticator: false,
  passedSecondStep: false,
};

const read = async (release: number, pressedBy: typeof press | null = null) =>
  (
    await askAsSite(
      "data.count",
      { collection: "requests", where: {}, language: null },
      pressedBy,
      null,
      release,
    )
  ).json();
const probe = (release: number) => onSite(whichReleasePath, undefined, release);

async function preparing(first = ordinary) {
  const live = await openSite(first);
  const owner = await openAsOwner();
  const { id } = await owner.call("staff.me", {});
  const admin = await withApp(owner);
  const { get, post } = await openDeployer();
  const prepare = async (site = scoped) => {
    const response = await post("/deploy/prepare", JSON.stringify(site));
    expect(response.ok).toBe(true);
    return (await response.json<{ release: number }>()).release;
  };
  const approve = async (release: number) => {
    const { revision } = await owner.call("staff.scope_review", { release });
    await admin.call("staff.approve_scope", { release, revision });
  };
  const status = async () => (await get("/deploy/status")).json();
  return { live, id, owner, prepare, approve, status };
}

it("opens a restricted site with no grants and lets its first owner assign a branch", async () => {
  const release = await openSite(scoped);
  const owner = await openAsOwner();
  const { id } = await owner.call("staff.me", {});
  const grants = await owner.call("staff.assignments", { id });
  expect(grants.assignments).toEqual([]);
  await owner.call("records.create", {
    collection: "branches",
    id: "syd",
    values: { name: "Sydney" },
  });
  const change = { change: "create", ...request, values: { branchId: "syd" } };
  expect(
    await (await askAsSite("data.write", { changes: [change] }, null, null, release)).json(),
  ).toMatchObject({ ok: [{ id: "one" }] });
  await expect(owner.call("records.open", request)).rejects.toMatchObject({ code: "not_allowed" });
  const admin = await withApp(owner);
  await admin.call("staff.save_assignments", {
    id,
    directory: "branches",
    revision: grants.revision,
    assignments: [{ target: "syd", role: "manager" }],
  });
  expect(await owner.call("records.open", request)).toMatchObject({ record: { id: "one" } });
});

it("keeps the approved candidate open for new bookings on both releases", async () => {
  const { live, owner, prepare, approve, status } = await preparing();
  await owner.call("records.create", {
    collection: "branches",
    id: "syd",
    values: { name: "Sydney" },
  });
  const release = await prepare();
  await approve(release);
  expect((await probe(release)).status).toBe(200);
  for (const [number, id, count] of [
    [release, "first", 1],
    [live, "second", 2],
  ] as const) {
    const change = { change: "create", collection: "requests", id, values: { branchId: "syd" } };
    const booking = await askAsSite("data.write", { changes: [change] }, null, null, number);
    expect(await booking.json()).toMatchObject({ ok: [{ id }] });
    expect(await read(release)).toEqual({ ok: count });
  }
  await activateRelease(release);
  expect(await status()).toMatchObject({ live: release });
  expect(await read(release)).toEqual({ ok: 2 });
  await expect(
    owner.call("records.open", { collection: "requests", id: "first" }),
  ).rejects.toMatchObject({ code: "not_allowed" });
});

const checkoutReleases = ["live", "candidate"] as const;

async function startCheckout(where: (typeof checkoutReleases)[number]) {
  const payments = { currencies: { GBP: "stripe" } } as const;
  const bookings = { ...requests, capacity: [{ max: 1, per: ["branchId"] }] };
  const { live, owner, prepare, approve } = await preparing(
    siteOf({ payments, collections: { branches, requests: bookings } }),
  );
  await owner.call("records.create", {
    collection: "branches",
    id: "syd",
    values: { name: "Sydney" },
  });
  const release = await prepare(
    siteOf({
      payments,
      collections: { branches, requests: { ...bookings, staffScope: "branchId" } },
    }),
  );
  await approve(release);
  const sale = {
    title: "Class",
    amount: { $money: [1000, "GBP"] },
    returnTo: "/thanks",
    cameFrom: "/",
    buyer: { name: null, email: "ines@home.example", place: null },
    taxCode: null,
    times: null,
    metadata: {},
    creates: { requests: [{ branchId: "syd" }] },
    opens: null,
    until: null,
    every: null,
    first: null,
    for: null,
    once: null,
  };
  const start = await askAsSite(
    "payments.start",
    sale,
    null,
    null,
    where === "live" ? live : release,
  );
  const { ok } = await start.json<{ ok?: { url: string } }>();
  assert.isDefined(ok);
  expect(await read(release)).toEqual({ ok: 0 });
  return { live, release, url: ok.url };
}

it.each(checkoutReleases)(
  "keeps approval when a checkout on the %s release settles",
  async (where) => {
    const { release, url } = await startCheckout(where);
    const deployer = await openDeployer(studioAddress);
    const paid = await deployer.post("/simulation/pay", JSON.stringify({ url, outcome: "paid" }));
    expect(paid.ok).toBe(true);
    await settle();
    expect(await read(release)).toEqual({ ok: 1 });
    expect((await probe(release)).status).toBe(200);
    await activateRelease(release);
    expect(await read(release)).toEqual({ ok: 1 });
  },
);

it.each(checkoutReleases)(
  "keeps approval when a checkout on the %s release expires",
  async (where) => {
    const { live, release } = await startCheckout(where);
    const place = { branchId: "syd" };
    const left = await askAsSite("data.left", { collection: "requests", place }, null, null, live);
    expect(await left.json()).toEqual({ ok: 0 });
    await advanceTo(Date.now() + 3_600_000);
    const change = { change: "create", ...request, values: place };
    const booking = await askAsSite("data.write", { changes: [change] }, null, null, live);
    expect(await booking.json()).toMatchObject({ ok: [{ id: request.id }] });
    expect(await read(release)).toEqual({ ok: 1 });
    expect((await probe(release)).status).toBe(200);
    await activateRelease(release);
    expect(await read(release)).toEqual({ ok: 1 });
  },
);

it("withdraws approval when a live writer omits the candidate's required destination", async () => {
  const { live, owner, prepare, approve, status } = await preparing(
    siteOf({
      collections: {
        branches,
        requests: {
          ...requests,
          fields: { branchId: { ...requests.fields.branchId, optional: true } },
        },
      },
    }),
  );
  const release = await prepare();
  await approve(release);
  expect((await probe(release)).status).toBe(200);
  await owner.call("records.create", { ...request, values: { branchId: null } });
  expect(await read(release)).toMatchObject({ failed: expect.stringContaining("review") });
  await expect(activateRelease(release)).rejects.toThrow(/422.*branchId/u);
  expect(await status()).toMatchObject({ live });
});

it("withdraws approval when a booking moves between valid branches after the probe", async () => {
  const { live, owner, prepare, approve, status } = await preparing();
  await owner.call("records.create", {
    collection: "branches",
    id: "syd",
    values: { name: "Sydney" },
  });
  await owner.call("records.create", {
    collection: "branches",
    id: "per",
    values: { name: "Perth" },
  });
  await owner.call("records.create", { ...request, values: { branchId: "syd" } });
  const release = await prepare();
  const blocked = await probe(release);
  expect(blocked.status).toBe(422);
  expect(await blocked.json()).toMatchObject({
    release,
    refused: expect.stringContaining("review"),
  });
  expect(await read(release)).toMatchObject({ failed: expect.stringContaining("review") });
  await expect(activateRelease(release)).rejects.toThrow(/422.*review/u);
  await approve(release);
  expect((await probe(release)).status).toBe(200);
  expect(await read(release)).toEqual({ ok: 1 });
  const transfer = { change: "update", ...request, values: { branchId: "per" }, if: null };
  const moved = await askAsSite("data.write", { changes: [transfer] }, null, null, live);
  expect(await moved.json()).toMatchObject({ ok: [{ id: "one", branchId: "per" }] });
  expect(await read(release)).toMatchObject({ failed: expect.stringContaining("review") });
  await expect(activateRelease(release)).rejects.toThrow(/422.*review/u);
  expect(await status()).toMatchObject({ live });
  expect(await owner.call("records.open", request)).toMatchObject({ record: { id: "one" } });
  await approve(release);
  const changed = await prepare({ ...scoped, name: "Another build" });
  await expect(activateRelease(changed)).rejects.toThrow(/422.*review/u);
  const retry = await prepare();
  await activateRelease(retry);
  expect(await status()).toMatchObject({ live: retry, staffScope: { required: true } });
  await expect(owner.call("records.open", request)).rejects.toMatchObject({ code: "not_allowed" });
});

it("refuses staff attribution through pending and historical pins and reviews rollback", async () => {
  const { live, id, prepare, approve, status } = await preparing();
  const release = await prepare();
  await approve(release);
  const nested = { ...press, id };
  const denied = { failed: expect.stringContaining("live release") };
  expect(await read(release, nested)).toMatchObject(denied);
  await activateRelease(release);
  expect(await read(live, nested)).toMatchObject(denied);
  expect(await read(live)).toEqual({ ok: 0 });
  expect((await probe(live)).status).toBe(422);
  await expect(activateRelease(live)).rejects.toThrow(/422.*review/u);
  await approve(live);
  await activateRelease(live);
  expect(await status()).toMatchObject({ live, staffScope: { required: false } });
  expect(await read(release, nested)).toMatchObject(denied);
  expect(await read(live, nested)).toEqual({ ok: 0 });
  await expect(activateRelease(release)).rejects.toThrow(/422.*review/u);
});

it("undoes an activation that removes the reviewer and keeps the approval for retry", async () => {
  const { live, prepare, approve, status } = await preparing();
  const release = await prepare();
  await approve(release);
  await rows(`CREATE TRIGGER demote_reviewer AFTER INSERT ON staff_active_scopes
    BEGIN UPDATE staff_users SET role = 'manager'; END`);
  await expect(activateRelease(release)).rejects.toThrow(/422/u);
  expect(await status()).toMatchObject({ live, staffScope: { required: false } });
  await rows("DROP TRIGGER demote_reviewer");
  await activateRelease(release);
  expect(await status()).toMatchObject({ live: release, staffScope: { required: true } });
});

it("refuses a cached release whose live definition no longer matches the stored restriction", async () => {
  const live = await openSite(scoped);
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(ordinary));
  const { release } = await prepared.json<{ release: number }>();
  expect(await read(live)).toEqual({ ok: 0 });
  await rows(
    "UPDATE pakshi_releases SET definition = ? WHERE number = ?",
    JSON.stringify(ordinary),
    live,
  );
  expect(await read(live)).toMatchObject({ failed: expect.stringContaining("restrictions") });
  await expect(activateRelease(release)).rejects.toThrow(/422.*restrictions/u);
  await rows(
    "UPDATE pakshi_releases SET definition = ? WHERE number = ?",
    JSON.stringify({ ...scoped, format: 99 }),
    live,
  );
  expect((await probe(release)).status).toBe(422);
  await expect(activateRelease(release)).rejects.toThrow(/422.*cannot read/u);
});

it("reports records that need a destination before the release can be prepared", async () => {
  await openSite(
    siteOf({
      collections: {
        branches,
        requests: {
          ...requests,
          fields: { branchId: { ...requests.fields.branchId, optional: true } },
        },
      },
    }),
  );
  const owner = await openAsOwner();
  await owner.call("records.create", {
    collection: "branches",
    id: "syd",
    values: { name: "Sydney" },
  });
  await owner.call("records.create", {
    collection: "requests",
    id: "one",
    values: { branchId: "syd" },
  });
  await owner.call("records.create", {
    collection: "requests",
    id: "two",
    values: { branchId: null },
  });
  const deployer = await openDeployer();
  const preview = await deployer.post("/deploy/left-behind", JSON.stringify(scoped));
  expect(await preview.json()).toMatchObject({
    remarks: expect.arrayContaining([
      expect.stringMatching(/requests.branchId.*branches.*2 records.*1 .*live/u),
      expect.stringMatching(/1 staff member.*must review/u),
    ]),
  });
  const prepare = await deployer.post("/deploy/prepare", JSON.stringify(scoped));
  expect(prepare.status).toBe(422);
  expect(await prepare.text()).toMatch(/requests.branchId.*1 entry/u);
});
