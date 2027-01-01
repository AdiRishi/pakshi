import type { EmailMeter, MailService } from "@repo/cloud-contract/limits";
import type { SearchEdit, SearchRequest } from "@repo/cloud-projects";
import { day, minute } from "@repo/definition/time";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const midnight = Date.UTC(2040, 0, 2);
const now = midnight + 90 * minute;
const admin = { accountId: crypto.randomUUID(), grant: crypto.randomUUID() };
const owner = {
  projectId: crypto.randomUUID(),
  organizationId: crypto.randomUUID(),
  ownership: 0,
  since: new Date(midnight),
};
const other = { ...owner, projectId: crypto.randomUUID() };
const sites = [owner, other];
const engine = exports.default;
const controls = (meter: EmailMeter, request: SearchRequest, inventory = sites) =>
  engine.mailAllowances(meter, admin, inventory, request, async () => true);
const read = (meter: EmailMeter, inventory = sites) => controls(meter, { kind: "read" }, inventory);

async function change(meter: EmailMeter, edit: SearchEdit, inventory = sites) {
  const current = await read(meter, inventory);
  expect.assert(current.kind === "current");
  const review = await controls(
    meter,
    { kind: "review", revision: current.revision, edit, reason: "January trial" },
    inventory,
  );
  expect.assert(review.kind === "review");
  expect(await controls(meter, { kind: "apply", token: review.token }, inventory)).toMatchObject({
    kind: "applied",
  });
}

const empty = async () => ({});
const accepted = async () => {};
const mail: MailService = exports.HostedMail;
const send = async (
  purpose: "notice" | "letter" | "code",
  project = "walks",
  start = accepted,
  previewId: string | null = null,
) => mail.send({ project, purpose, previewId }, empty, start);

beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  await engine.updateUsageOwner(owner, { kind: "register" });
  await engine.initializeMail({
    forAll: 2,
    sites: [{ projectId: owner.projectId, name: "walks", emailsADay: 1 }],
  });
  await engine.updateUsageOwner(other, { kind: "register", name: "songs" });
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("admits one recipient across letters and notices and holds a lost provider reply", async () => {
  await change("recipients", { kind: "defaults", site: null, organization: 2, installation: 1 });
  const starts: string[] = [];
  const lost = async () => {
    starts.push("started");
    throw new Error("Lost acknowledgement");
  };
  const results = await Promise.allSettled([
    send("letter", "walks", lost),
    send("notice", "songs", lost),
  ]);
  expect(starts).toEqual(["started"]);
  expect(results).toContainEqual({
    status: "fulfilled",
    value: { kind: "wait", roomAt: midnight + day },
  });
  expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
  expect(await send("notice")).toEqual({ kind: "wait", roomAt: midnight + day });
  expect(await send("code")).toEqual({ kind: "sent" });
  expect(await read("recipients")).toMatchObject({ installation: { used: 1, refused: 2 } });
  expect(await read("letter")).toMatchObject({
    sites: [
      { remaining: 0, combined: true },
      { remaining: 0, combined: true },
    ],
  });
  const reports = await engine.readSiteUsage(sites, 1);
  const total = (id: string) =>
    reports
      .flatMap(({ report }) => report.meters)
      .filter(({ meter }) => meter === id)
      .reduce((sum, { today }) => sum + ("total" in today ? (today.total ?? 0) : 0), 0);
  expect(total("email.attempted")).toBe(2);
  expect(total("email.accepted")).toBe(1);
});

it("retains installed site windows and waits for the last applicable limit to reopen", async () => {
  const until = midnight + day + minute;
  expect(await read("notice")).toMatchObject({
    sites: [{ site: { pending: true } }, { site: { limit: 2 } }],
  });
  const previous = async () => ({
    notice: { amount: 1, until },
    letter: { amount: 1, until: now + minute },
    code: { amount: 2_000, until: now + 2 * minute },
  });
  await change("recipients", { kind: "defaults", site: null, organization: 1, installation: 2 });
  expect(
    await mail.send({ project: "walks", purpose: "letter", previewId: null }, previous, accepted),
  ).toEqual({ kind: "sent" });
  expect(await send("notice")).toEqual({ kind: "wait", roomAt: until });
  expect(await send("letter")).toEqual({ kind: "wait", roomAt: midnight + day });
  expect(await send("code")).toEqual({ kind: "wait", roomAt: now + 2 * minute });
  expect(await read("letter")).toMatchObject({
    sites: [{ site: { used: 2, limit: 2, until: now + minute } }, { site: { limit: 4 } }],
  });
  expect(await engine.mailWarnings()).toContainEqual(
    expect.objectContaining({
      meter: "notice",
      until,
      sites: [expect.objectContaining({ site: "spent" })],
    }),
  );
  vi.mocked(Date.now).mockReturnValue(midnight + day);
  expect(await send("notice")).toEqual({ kind: "wait", roomAt: until });
  expect(await send("code")).toEqual({ kind: "sent" });
  vi.mocked(Date.now).mockReturnValue(until);
  expect(await send("notice")).toEqual({ kind: "sent" });
  expect(await send("notice")).toMatchObject({ kind: "wait", roomAt: until + day });
});

it("pools different previews under one parent and shares organization capacity with live mail", async () => {
  await change("recipients", { kind: "defaults", site: null, organization: 2, installation: 3 });
  const preview = () => send("notice", "walks", accepted, crypto.randomUUID().replaceAll("-", ""));
  expect(await preview()).toEqual({ kind: "sent" });
  expect(await preview()).toEqual({ kind: "wait", roomAt: now + day });
  expect(await send("notice")).toEqual({ kind: "sent" });
  expect(await send("letter", "songs")).toEqual({ kind: "wait", roomAt: midnight + day });
  expect(await read("recipients")).toMatchObject({
    installation: { used: 2 },
    sites: [
      { site: { used: 1 }, organization: { used: 2 } },
      { site: { used: 0 }, organization: { used: 2 } },
    ],
  });
  expect(await read("letter")).toMatchObject({ installation: { used: 0 } });
  expect(await send("code", "songs")).toEqual({ kind: "sent" });
});

it("honors expiry, policy reductions and undo without forgiving earlier attempts", async () => {
  await change("notice", {
    kind: "exception",
    projectId: owner.projectId,
    limit: 0,
    expires: now + minute,
  });
  expect(await send("notice")).toEqual({ kind: "wait", roomAt: now + minute });
  vi.mocked(Date.now).mockReturnValue(now + minute);
  expect(await send("notice")).toEqual({ kind: "sent" });
  await change("notice", { kind: "defaults", site: 0, organization: null, installation: null });
  expect(await send("notice")).toEqual({ kind: "wait", roomAt: null });
  await change("notice", { kind: "undo" });
  expect(await send("notice")).toEqual({ kind: "sent" });
  await engine.initializeMail({ forAll: 1000, sites: [] });
  expect(await send("notice")).toEqual({ kind: "wait", roomAt: now + minute + day });
});

it("keeps a transferred site's spend but leaves the shared charge with the old organization", async () => {
  await change("recipients", { kind: "defaults", site: null, organization: 1, installation: 2 });
  expect(await send("notice")).toEqual({ kind: "sent" });
  const buyer = {
    ...owner,
    organizationId: crypto.randomUUID(),
    ownership: 1,
    since: new Date(now + 1),
  };
  const version = crypto.randomUUID();
  await engine.updateUsageOwner(owner, {
    kind: "pause",
    version,
    organizationId: buyer.organizationId,
    ownership: buyer.ownership,
  });
  expect(await send("letter")).toEqual({ kind: "unavailable" });
  await engine.updateUsageOwner(buyer, { kind: "finish", version });
  vi.mocked(Date.now).mockReturnValue(now + 1);
  expect(await send("notice")).toEqual({ kind: "wait", roomAt: now + day });
  expect(await send("letter", "songs")).toEqual({ kind: "wait", roomAt: midnight + day });
  expect(await send("letter")).toEqual({ kind: "sent" });
  expect(await engine.readSiteUsage([owner], 1)).toEqual([]);
  const [report] = await engine.readSiteUsage([buyer], 1);
  expect(report?.mail.find(({ meter }) => meter === "notice")).toMatchObject({
    used: null,
    refused: null,
    remaining: 0,
  });
  expect(
    report?.report.meters.find(({ meter }) => meter === "email.attempted")?.today,
  ).toMatchObject({ total: 1 });
});

it("keeps the last recipient available when recording the start fails and holds it across restart", async () => {
  const usage = env.USAGE.getByName("installation");
  await change("recipients", { kind: "defaults", site: null, organization: null, installation: 1 });
  const deliveries: string[] = [];
  const deliver = async () => {
    deliveries.push("notice");
  };
  await runInDurableObject(usage, (_, state) => {
    state.storage.sql.exec("ALTER TABLE pakshi_usage RENAME TO unavailable");
  });
  await expect(send("notice", "walks", deliver)).rejects.toThrow("pakshi_usage");
  expect(deliveries).toEqual([]);
  await runInDurableObject(usage, (_, state) => {
    state.storage.sql.exec("ALTER TABLE unavailable RENAME TO pakshi_usage");
  });
  expect(await send("notice", "walks", deliver)).toEqual({ kind: "sent" });
  await expect(runInDurableObject(usage, (_, state) => state.abort("Restart"))).rejects.toThrow(
    "Restart",
  );
  expect(await send("letter", "songs")).toEqual({ kind: "wait", roomAt: midnight + day });
  expect(deliveries).toEqual(["notice"]);
});

it("keeps a last-minute warning through the next window and drops the former site's alert on transfer", async () => {
  await change("recipients", { kind: "defaults", site: 1, organization: 1, installation: 1 });
  const until = midnight + day;
  vi.mocked(Date.now).mockReturnValue(until - 1);
  expect(await send("notice")).toEqual({ kind: "sent" });
  vi.mocked(Date.now).mockReturnValue(until + minute);
  expect(await send("letter", "songs")).toEqual({ kind: "sent" });
  const previous = async () =>
    (await engine.mailWarnings()).find(
      (warning) => warning.meter === "recipients" && warning.until === until,
    );
  expect(await previous()).toMatchObject({
    installation: "spent",
    sites: expect.arrayContaining([{ owner, site: "spent", organization: "spent" }]),
  });
  const buyer = {
    ...owner,
    organizationId: crypto.randomUUID(),
    ownership: 1,
    since: new Date(until + minute),
  };
  const version = crypto.randomUUID();
  await engine.updateUsageOwner(owner, {
    kind: "pause",
    version,
    organizationId: buyer.organizationId,
    ownership: 1,
  });
  expect(await engine.updateUsageOwner(buyer, { kind: "finish", version })).not.toBeNull();
  expect((await previous())?.sites).toEqual([{ owner: other, site: null, organization: "spent" }]);
  vi.mocked(Date.now).mockReturnValue(until + day);
  expect(await previous()).toBeUndefined();
});

it("requires a matching assignment after restore and keeps the first-use window through redeploy", async () => {
  expect(await send("notice")).toEqual({ kind: "sent" });
  await engine.suspendUnassigned(owner.projectId);
  await engine.initializeMail({ forAll: 1000, sites: [] });
  expect(await send("letter")).toEqual({ kind: "unavailable" });
  await engine.updateUsageOwner(
    { ...owner, organizationId: crypto.randomUUID() },
    { kind: "check", name: "walks" },
  );
  expect(await send("letter")).toEqual({ kind: "unavailable" });
  await engine.updateUsageOwner(owner, { kind: "check", name: "walks" });
  await engine.updateUsageOwner(owner, { kind: "register", name: "walks" });
  expect(await send("letter")).toEqual({ kind: "sent" });
  expect(await send("notice")).toEqual({ kind: "wait", roomAt: now + day });
});

it("retains a site's 80% warning across its first-use reset, even after another attempt starts", async () => {
  await change("notice", {
    kind: "exception",
    projectId: owner.projectId,
    limit: 5,
    expires: null,
  });
  await send("notice");
  vi.mocked(Date.now).mockReturnValue(now + day - 1);
  for (let i = 0; i < 3; i++) await send("notice");
  vi.mocked(Date.now).mockReturnValue(now + day);
  expect(await send("notice")).toEqual({ kind: "sent" });
  expect(await engine.mailWarnings()).toContainEqual({
    until: now + day,
    meter: "notice",
    installation: null,
    sites: [{ owner, site: "near", organization: null }],
  });
});
