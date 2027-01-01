import {
  type RecoveryDecision,
  RecoveryOutcome,
  RecoveryStatus,
} from "@repo/definition/deployment-api";
import { siteObjectName } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { codeFrom } from "@repo/testing/authenticator";
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { applyRestoreRules, openDeployer } from "../integration/deployer.ts";
import {
  ada,
  type Approval,
  type Member,
  simulateCloudflare,
  siteAccount,
} from "../support/cloudflare-sign-in.ts";
import { rows } from "../support/database.ts";
import {
  openAsColleague,
  openAsOwner,
  openSite,
  openStudio,
  siteOf,
  studioAddress,
} from "../support/studio.ts";

const start = Date.UTC(2040, 0, 2, 12);
const hour = 3_600_000;
const maya = "maya@site.example";
const olga = "olga@site.example";
const path = "/deploy/studio-recovery";
const standalone = {
  VERSION: { id: crypto.randomUUID(), tag: "", timestamp: "2040-01-01T00:00:00Z" },
  PAKSHI_ACCOUNT: siteAccount.id,
};
const school = siteOf({ email: { from: "hello@site.example", provider: "site" } });

type Decision = typeof RecoveryDecision.Type;

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: start }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const key of ["VERSION", "PAKSHI_ACCOUNT", "DEPLOYERS"]) Reflect.deleteProperty(env, key);
});

async function setup(definition = school) {
  Object.assign(env, standalone);
  await openSite(definition);
  const owner = await openAsOwner();
  const cloudflare = simulateCloudflare();
  // A command makes a new key when the old one has run out.
  const post = async (step: string, body: Json) =>
    (await openDeployer(studioAddress)).post(`${path}/${step}`, JSON.stringify(body));
  const read = async (response: Response) => {
    const body = await response.json();
    return response.ok
      ? { ok: body }
      : { refused: Schema.decodeUnknownSync(Refused)(body).refused };
  };
  const status = async () =>
    Schema.decodeUnknownSync(RecoveryStatus)(
      await (await (await openDeployer(studioAddress)).get(path)).json(),
    );
  const begin = async (decision: Decision) =>
    read(await post("start", { client: "own-client", accountName: siteAccount.name, decision }));
  const authorize = async (decision: Decision) => {
    const begun = await begin(decision);
    if ("refused" in begun) throw new Error(begun.refused);
    return Schema.decodeUnknownSync(Authorize)(begun.ok).authorize;
  };
  const confirm = async (proof: { state: string; code: string }) => {
    const answer = await read(await post("confirm", proof));
    return "ok" in answer
      ? { ok: Schema.decodeUnknownSync(RecoveryOutcome)(answer.ok) }
      : { refused: answer.refused };
  };
  const decide = async (
    decision: Decision,
    person: readonly Member[] = [ada],
    options: Approval = {},
  ) => confirm(cloudflare.approve(await authorize(decision), person, options));
  return { owner, cloudflare, status, begin, authorize, confirm, decide };
}
type Site = Awaited<ReturnType<typeof setup>>;
const Refused = Schema.Struct({ refused: Schema.String });
const Authorize = Schema.Struct({ authorize: Schema.String });

const ask: Decision = {
  kind: "request",
  email: maya,
  displaced: olga,
  reason: "Olga left and nobody can reach her.",
};

async function requested(site: Site) {
  const answer = await site.decide(ask);
  assert("ok" in answer && answer.ok?.status.pending);
  return answer.ok.status.pending;
}

const invitation = (id: string, { handoff = true, unnotified = true } = {}): Decision => ({
  kind: "invite",
  id,
  previous: null,
  handoff,
  unnotified,
});

/** After the wait, somebody without an account sets one up and accepts. */
async function accepted(site: Site) {
  const { id, deadline } = await requested(site);
  vi.setSystemTime(deadline);
  const invited = await site.decide(invitation(id));
  assert("ok" in invited && invited.ok?.url);
  const token = new URL(invited.ok.url).hash.slice(1);
  const browser = openStudio();
  const { address, enrollment, recoveryCodes } = await browser.signIn("sign_in.prepare_successor", {
    token,
    name: "Maya",
    password: "the new owner's password",
  });
  await browser.signIn("sign_in.confirm_successor", {
    token,
    enrollment,
    code: await codeFrom(address),
  });
  const { pending } = await site.status();
  assert(pending?.invitation?.accepted);
  const finish: Decision = { kind: "finish", id, invitation: pending.invitation.id };
  return { id, browser, recoveryCodes, finish };
}

it("replaces only the named owner after the wait, the successor's own enrollment and a fresh approval for each step", async () => {
  const site = await setup();
  const lee = await openAsColleague(site.owner, "Lee", "manager");
  const { browser, finish, recoveryCodes } = await accepted(site);
  await expect(browser.call("staff.me", {})).rejects.toMatchObject({ code: "signed_out" });
  expect(await site.owner.call("staff.me", {})).toMatchObject({ role: { id: "owner" } });

  expect(await site.decide(finish)).toMatchObject({
    ok: { url: null, status: { pending: null, lastCompletedAt: Date.now() } },
  });
  await expect(site.owner.call("staff.me", {})).rejects.toMatchObject({ code: "signed_out" });
  expect(await lee.call("staff.me", {})).toMatchObject({ role: { id: "manager" } });
  await browser.signIn("sign_in.start", { email: maya, password: "the new owner's password" });
  const [code = ""] = recoveryCodes;
  await browser.signIn("sign_in.finish", { code });
  expect(await browser.call("staff.me", {})).toMatchObject({ email: maya, role: { id: "owner" } });
  // First setup must not open again, and a repeated answer must not run again.
  expect(await site.begin(finish)).toMatchObject({ refused: expect.stringMatching(/changed/u) });
  expect(site.cloudflare.liveTokens()).toBe(0);
});

const elsewhere = { id: "b".repeat(32), name: siteAccount.name };
it.each<[string, readonly Member[]]>([
  ["a deploy-only member", [{ ...ada, roles: ["Workers Platform Admin"] }]],
  ["an ordinary administrator", [{ ...ada, roles: ["Administrator"] }]],
  ["a Super Administrator of another account with the same name", [{ ...ada, account: elsewhere }]],
  ["somebody who hasn't accepted the membership", [{ ...ada, status: "pending" }]],
  ["two memberships for the same account", [ada, { ...ada, id: "second" }]],
  ["somebody without a membership", []],
])("refuses %s and ends the temporary access", async (_, person) => {
  const site = await setup();
  expect(await site.decide(ask, person)).toMatchObject({
    refused: expect.stringContaining("Nothing in Studio has changed"),
  });
  expect((await site.status()).pending).toBeNull();
  expect(site.cloudflare.liveTokens()).toBe(0);
});

it("finds the site's account beside another one with the same name", async () => {
  const site = await setup();
  const roles = ["Administrator Read Only"];
  const person = [{ ...ada, id: "other", account: elsewhere, roles }, ada];
  expect(await site.decide(ask, person)).toHaveProperty("ok");
});

it("refuses a client with more access than it needs", async () => {
  const site = await setup();
  const scope = "memberships.read workers-scripts.write";
  expect(await site.decide(ask, [ada], { scope })).toHaveProperty("refused");
  expect((await site.status()).pending).toBeNull();
  expect(site.cloudflare.liveTokens()).toBe(0);
});

it("takes each authorization once, for the newest decision and for ten minutes", async () => {
  const site = await setup();
  const { approve } = site.cloudflare;
  const earlier = approve(await site.authorize(ask));
  const late = approve(await site.authorize({ ...ask, email: "sam@site.example" }));
  expect(await site.confirm(earlier)).toHaveProperty("refused");
  // A code that Cloudflare gave for another decision can't stand in for this one.
  expect(await site.confirm({ state: late.state, code: earlier.code })).toHaveProperty("refused");
  expect(await site.confirm(late)).toHaveProperty("refused");

  const slow = approve(await site.authorize(ask));
  vi.setSystemTime(start + 10 * 60_000);
  expect(await site.confirm(slow)).toHaveProperty("refused");
  expect((await site.status()).pending).toBeNull();

  const proof = approve(await site.authorize(ask));
  expect(await site.confirm(proof)).toHaveProperty("ok");
  expect(await site.confirm(proof)).toHaveProperty("refused");
});

it.each<[string, (site: Site) => Promise<void>]>([
  [
    "a newer authorization starts",
    async (site) => {
      await site.authorize({ ...ask, email: "sam@site.example" });
    },
  ],
  [
    "the site gets another key",
    async () => {
      const { post } = await openDeployer(studioAddress);
      expect((await post("/deploy/key", JSON.stringify({ duringRewind: false }))).ok).toBe(true);
    },
  ],
  ["it runs out", async () => void vi.setSystemTime(start + 10 * 60_000)],
])("drops an approval if %s while Cloudflare answers", async (_, change) => {
  const site = await setup();
  const during = () => change(site);
  expect(await site.decide(ask, [ada], { during })).toMatchObject({
    refused: expect.stringContaining("start again"),
  });
  expect((await site.status()).pending).toBeNull();
  expect(site.cloudflare.liveTokens()).toBe(0);
  expect(await site.decide(ask)).toHaveProperty("ok");
});

it("keeps the 24 hours and lets only the same administrator go on", async () => {
  const site = await setup();
  const { id } = await requested(site);
  const grace = { ...ada, id: "grace-membership" };
  vi.setSystemTime(start + 24 * hour - 1);
  expect(await site.begin(invitation(id))).toMatchObject({
    refused: expect.stringContaining("2040-01-03T12:00:00.000Z"),
  });
  vi.setSystemTime(start + 24 * hour);
  expect(await site.decide(invitation(id), [grace])).toHaveProperty("refused");
  // Whoever has lost the role since the request can't go on with it either.
  expect(await site.decide(invitation(id), [{ ...ada, roles: [] }])).toHaveProperty("refused");
  expect((await site.status()).pending?.invitation).toBeNull();
  expect(await site.decide({ kind: "cancel", id }, [grace])).toMatchObject({
    ok: { status: { pending: null } },
  });
  expect(await site.begin(invitation(id))).toHaveProperty("refused");
});

it("recovers without mail or a reachable owner once the administrator accepts that no notice is confirmed", async () => {
  const site = await setup(Struct.omit(siteOf({}), ["email"]));
  const { id, deadline, notices } = await requested(site);
  expect(notices).toEqual({ accepted: 0, waiting: 0, failed: 0 });
  vi.setSystemTime(deadline);
  expect(await site.begin(invitation(id, { unnotified: false }))).toMatchObject({
    refused: expect.stringContaining("without a confirmed notice"),
  });
  expect(await site.decide(invitation(id))).toMatchObject({
    ok: { url: expect.stringContaining("/studio/succession#") },
  });
  const [line] = await rows(
    "SELECT note FROM pakshi_activity WHERE operation = 'staff.approve_recovery'",
  );
  expect(line?.["note"]).toContain("without a confirmed notice");
});

it("tells the owners at the request and emails the invitation without showing its link", async () => {
  const site = await setup();
  const inbox = async () => {
    await runDurableObjectAlarm(env.OBJECT.getByName(siteObjectName));
    return (await env.SITE.fetch("https://site/emails")).json<{ to: string; text: string }[]>();
  };
  const { id, deadline } = await requested(site);
  await vi.waitFor(async () =>
    expect(await inbox()).toContainEqual({ to: olga, text: expect.stringContaining(maya) }),
  );
  vi.setSystemTime(deadline);
  const invited = await site.decide(invitation(id, { handoff: false, unnotified: false }));
  expect(invited).toMatchObject({ ok: { url: null } });
  await vi.waitFor(async () =>
    expect(await inbox()).toContainEqual({
      to: maya,
      text: expect.stringContaining("/studio/succession#"),
    }),
  );
});

it("freezes when an owner objects, also while the administrator signs in", async () => {
  const site = await setup();
  const { id, deadline } = await requested(site);
  vi.setSystemTime(deadline);
  const proof = site.cloudflare.approve(await site.authorize(invitation(id)));
  await site.owner.call("staff.object_to_succession", { id });
  expect(await site.confirm(proof)).toMatchObject({ refused: expect.stringContaining("objected") });
  expect((await site.status()).pending?.state).toBe("frozen");
  expect(await site.begin({ kind: "cancel", id })).toHaveProperty("refused");
  expect(await site.begin(ask)).toHaveProperty("refused");
});

it("stops an accepted successor when staff access changed before the end", async () => {
  const site = await setup();
  const { id, finish } = await accepted(site);
  await openAsColleague(site.owner, "Lee", "manager");
  expect(await site.begin(finish)).toMatchObject({ refused: expect.stringContaining("Cancel it") });
  expect((await site.status()).pending?.state).toBe("changed");
  expect(await site.owner.call("staff.me", {})).toMatchObject({ role: { id: "owner" } });
  expect(await site.decide({ kind: "cancel", id })).toHaveProperty("ok");
  expect(await site.decide(ask)).toHaveProperty("ok");
});

it("expires a request that nobody finished within a week of the wait", async () => {
  const site = await setup();
  const { id } = await requested(site);
  vi.setSystemTime(start + 8 * 24 * hour);
  expect(await site.begin(invitation(id))).toHaveProperty("refused");
  expect((await site.status()).pending?.state).toBe("expired");
});

it.each([
  { loses: "memberships", ended: true },
  { loses: "revocation", ended: false },
] as const)(
  "changes nothing if Cloudflare's $loses answer gets lost, and can start again",
  async ({ loses, ended }) => {
    const site = await setup();
    const { finish } = await accepted(site);
    expect(await site.decide(finish, [ada], { loses })).toMatchObject({
      refused: expect.stringContaining("Nothing in Studio has changed"),
    });
    expect(site.cloudflare.liveTokens() === 0).toBe(ended);
    expect(await site.owner.call("staff.me", {})).toMatchObject({ role: { id: "owner" } });
    expect(await site.decide(finish)).toHaveProperty("ok");
  },
);

it("ends the request and its authorization when records are restored", async () => {
  const site = await setup();
  const { id } = await requested(site);
  const proof = site.cloudflare.approve(await site.authorize({ kind: "cancel", id }));
  await applyRestoreRules();
  expect((await site.status()).pending).toBeNull();
  expect(await site.confirm(proof)).toHaveProperty("refused");
});

it.each([
  { kind: "a hosted site", bindings: { DEPLOYERS: env.FILES } },
  { kind: "a site without a deployed version", bindings: { VERSION: undefined } },
  { kind: "a site that doesn't know its account", bindings: { PAKSHI_ACCOUNT: undefined } },
])("stays closed on $kind", async ({ bindings }) => {
  const site = await setup();
  Object.assign(env, bindings);
  const deployer = await openDeployer(studioAddress);
  expect((await deployer.get(path)).status).toBe(422);
  expect(await site.begin(ask)).toHaveProperty("refused");
});

it("gives a limited deployment key no way in", async () => {
  await setup();
  for (const purpose of ["backup", "import", "restore", "erasures"] as const) {
    const limited = await openDeployer(studioAddress, purpose);
    expect((await limited.get(path)).status).toBe(404);
    expect((await limited.post(`${path}/confirm`, "{}")).status).toBe(404);
  }
});
