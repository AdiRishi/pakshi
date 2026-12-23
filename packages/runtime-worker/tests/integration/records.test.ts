import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";

const repairs = {
  label: "Repairs",
  fields: {
    bike: "text",
    note: { type: "text", editable: true },
    acknowledged: { type: "date", optional: true, editable: true },
  },
  managed: { estimate: "integer" },
} as const;

const bindings = {
  CONFIG: {
    auth: { id: "auth" },
    data: { id: "data", collections: { repairs } },
  },
  DB: env.DB,
  MODE: "simulated",
  RUN_ID: "first",
  SITE_ORIGIN: "https://bikes.example",
  SITE_AUTH_SECRET: crypto.randomUUID(),
  STAFF_TOKEN: "private",
} as const;

const values = { bike: "Tourer", note: "Front wheel" };
const acknowledgement = { acknowledged: "2028-03-05" };

function staff(path: string, method = "GET") {
  return new Request("https://staff/" + path, {
    method,
    headers: { Authorization: "Bearer private" },
  });
}

async function start() {
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const site = new SiteApi(context, bindings);
  const init = await runtime.fetch(staff("initialize", "POST"));
  assert.equal(init.status, 200);
  const origin = bindings.SITE_ORIGIN;
  function auth(path: string, body: Record<string, string>, cookie = "") {
    return site.authHandle(
      new Request(origin + "/__pakshi/auth/" + path, {
        method: "POST",
        headers: { origin, cookie, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  }
  async function login(email: string) {
    const issued = await auth("request-code", { email, locale: "en" });
    assert.equal(issued.status, 200);
    const inbox = await runtime.fetch(staff("test-auth-inbox"));
    const { messages } = await inbox.json<{ messages: { email: string; code: string }[] }>();
    const message = messages.find((entry) => entry.email === email);
    assert(message);
    const verified = await auth("verify-code", { email, code: message.code });
    assert.equal(verified.status, 200);
    const cookie = verified.headers.get("set-cookie")?.split(";")[0];
    assert(cookie);
    return cookie;
  }
  return { runtime, site, login, auth };
}

it("keeps a rider's request private even when a second rider has its ID and version", async () => {
  const { site, login, auth } = await start();
  const ada = await login("ada@example.com");
  const ben = await login("ben@example.com");
  const saved = await site.recordCreate("repairs", "first", values, ada);
  assert(saved.status === "saved");
  const { id, version } = saved.record;
  expect(await site.recordGet("repairs", id, ada)).toEqual(saved.record);
  expect(await site.recordGet("repairs", id, ben)).toBeNull();
  expect(await site.recordUpdate("repairs", id, version, acknowledgement, ben)).toEqual({
    status: "missing",
  });
  const other = await site.recordCreateIfAbsent("repairs", "first", values, ben);
  assert(other.status === "saved");
  expect(other.record.owner).not.toBe(saved.record.owner);
  expect((await site.recordList("repairs", undefined, ben))?.items).toEqual([other.record]);
  expect((await auth("sign-out", {}, ben)).status).toBe(200);
  expect(await site.recordGet("repairs", other.record.id, ben)).toBeNull();
  expect(
    await site.recordUpdate("repairs", other.record.id, other.record.version, acknowledgement, ben),
  ).toEqual({
    status: "forbidden",
  });
  expect(await site.recordCreateIfAbsent("repairs", "first", values, ben)).toEqual({
    status: "forbidden",
  });
  expect(await site.recordGet("repairs", id, ada)).toEqual(saved.record);
});

it("rejects mixed patches and only clears editable optional fields", async () => {
  const { site, login } = await start();
  const cookie = await login("ada@example.com");
  const saved = await site.recordCreate("repairs", "first", values, cookie);
  assert(saved.status === "saved");
  const { id, version } = saved.record;
  for (const changes of [
    {},
    { ...acknowledgement, owner: "other" },
    { ...acknowledgement, estimate: 100 },
    { ...acknowledgement, bike: "Other" },
    { ...acknowledgement, ["__proto__"]: "other" },
    { acknowledged: "2028-02-30" },
    { note: null },
  ]) {
    expect(await site.recordUpdate("repairs", id, version, changes, cookie)).toEqual({
      status: "invalid",
    });
  }
  const updated = await site.recordUpdate("repairs", id, version, acknowledgement, cookie);
  assert(updated.status === "saved");
  expect(updated.record.values).toEqual({ ...values, ...acknowledgement });
  const cleared = await site.recordUpdate(
    "repairs",
    id,
    updated.record.version,
    { acknowledged: null },
    cookie,
  );
  assert(cleared.status === "saved");
  expect(cleared.record.values).toEqual(values);
  expect(cleared.record.version).not.toBe(version);
  expect(await site.recordGet("repairs", id, cookie)).toEqual(cleared.record);
});

it("checks the session, environment and query again on every page of a rider's history", async () => {
  const { site, login, auth } = await start();
  const ada = await login("ada@example.com");
  const ben = await login("ben@example.com");
  await site.recordCreate("repairs", "one", { ...values, note: "A" }, ada);
  const second = await site.recordCreate("repairs", "two", { ...values, note: "B" }, ada);
  assert(second.status === "saved");
  await site.recordCreate("repairs", "other", { ...values, note: "C" }, ben);
  const query = { where: { bike: "Tourer" }, orderBy: { note: "asc" }, limit: 1 } as const;
  const first = await site.recordList("repairs", query, ada);
  assert(first?.nextCursor);
  const next = { ...query, cursor: first.nextCursor };
  expect(await site.recordList("repairs", next, ben)).toBeNull();
  expect(await site.recordList("repairs", { ...next, where: { bike: "Other" } }, ada)).toBeNull();
  const preview = new SiteApi(createExecutionContext(), {
    ...bindings,
    SITE_ORIGIN: "https://preview.example",
  });
  expect(await preview.recordList("repairs", next, ada)).toBeNull();
  expect(await site.recordList("repairs", next, ada)).toEqual({
    items: [second.record],
    nextCursor: null,
  });
  expect((await auth("sign-out", {}, ada)).status).toBe(200);
  expect(await site.recordList("repairs", next, ada)).toBeNull();
});

it("keeps the rider's changes when a create-if-absent request is replayed", async () => {
  const { site, login } = await start();
  const cookie = await login("ada@example.com");
  const first = await site.recordCreateIfAbsent("repairs", "first", values, cookie);
  assert(first.status === "saved");
  const { id, version } = first.record;
  const changed = await site.recordUpdate("repairs", id, version, { note: "Rear wheel" }, cookie);
  assert(changed.status === "saved");
  expect(await site.recordCreateIfAbsent("repairs", "first", values, cookie)).toEqual(changed);
  expect(await site.recordCreate("repairs", "first", values, cookie)).toEqual({
    status: "conflict",
  });
  expect(
    await site.recordCreateIfAbsent("repairs", "second", { ...values, estimate: 30 }, cookie),
  ).toEqual({ status: "invalid" });
  expect((await site.recordList("repairs", undefined, cookie))?.items).toEqual([changed.record]);
});

it("checks the same version for a staff estimate and the rider's acknowledgement", async () => {
  const { runtime, site, login } = await start();
  const cookie = await login("ada@example.com");
  const saved = await site.recordCreate("repairs", "first", values, cookie);
  assert(saved.status === "saved");
  const { id, version } = saved.record;
  function estimate(reviewed: string, amount: number) {
    const request = new Request("https://staff/records/repairs", {
      method: "POST",
      headers: {
        Authorization: "Bearer private",
        "X-Pakshi-Staff": "mechanic",
        "X-Pakshi-Permissions": JSON.stringify(["records.manage"]),
      },
      body: JSON.stringify({ id, version: reviewed, value: String(amount) }),
    });
    return runtime.managedRecords(request, async () => ({
      status: "update",
      changes: { estimate: amount },
    }));
  }
  expect((await estimate(version, 125)).status).toBe(204);
  const priced = await site.recordGet("repairs", id, cookie);
  assert(priced);
  expect(priced.values.estimate).toBe(125);
  expect(await site.recordUpdate("repairs", id, version, acknowledgement, cookie)).toEqual({
    status: "conflict",
  });
  const acknowledged = await site.recordUpdate(
    "repairs",
    id,
    priced.version,
    acknowledgement,
    cookie,
  );
  assert(acknowledged.status === "saved");
  expect((await estimate(priced.version, 150)).status).toBe(409);
  expect((await site.recordGet("repairs", id, cookie))?.values).toEqual({
    ...values,
    ...acknowledgement,
    estimate: 125,
  });
});

it("rejects an acknowledgement from a different environment with the same restored row", async () => {
  const { site, login } = await start();
  const cookie = await login("ada@example.com");
  const saved = await site.recordCreate("repairs", "first", values, cookie);
  assert(saved.status === "saved");
  const { id, version } = saved.record;
  const preview = new SiteApi(createExecutionContext(), {
    ...bindings,
    SITE_ORIGIN: "https://preview.example",
  });
  const copy = await preview.recordGet("repairs", id, cookie);
  assert(copy);
  expect(copy.version).not.toBe(version);
  expect(await preview.recordUpdate("repairs", id, version, acknowledgement, cookie)).toEqual({
    status: "conflict",
  });
  const restarted = new SiteApi(createExecutionContext(), { ...bindings, RUN_ID: "second" });
  expect(await restarted.recordGet("repairs", id, cookie)).toEqual(saved.record);
  expect(
    (await restarted.recordUpdate("repairs", id, version, acknowledgement, cookie)).status,
  ).toBe("saved");
});
