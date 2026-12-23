import assert from "node:assert/strict";
import { test } from "node:test";

import { data, defineSite, on } from "pakshi";
import { createClient, runJob, type RuntimeBinding } from "pakshi/server";

const config = defineSite({
  modules: {
    account: data({
      collections: {
        repairs: {
          label: "Repairs",
          fields: { bike: "text", acknowledged: { type: "date", optional: true, editable: true } },
          managed: { estimate: "integer" },
        },
      },
    }),
  },
});

const cookie = "__Host-pakshi-site.session_token=rider";
const record = {
  id: "repair-1",
  version: "v1",
  owner: "ada",
  createdAt: 1,
  values: { bike: "Tourer", estimate: 125 },
};
const runtime: RuntimeBinding<typeof config> = {
  async recordCreate() {
    return { status: "forbidden" };
  },
  async recordCreateIfAbsent(collection, key, values, session) {
    assert.deepEqual(
      [collection, key, values, session],
      ["repairs", "first", { bike: "Tourer" }, cookie],
    );
    return { status: "saved", record };
  },
  async recordGet(collection, id, session) {
    if (session !== cookie || collection !== "repairs" || id !== record.id) return null;
    return record;
  },
  async recordUpdate(collection, id, ifVersion, changes, session) {
    assert.deepEqual(
      [collection, id, ifVersion, changes, session],
      ["repairs", "repair-1", "v1", { acknowledged: "2028-03-05" }, cookie],
    );
    return { status: "conflict" };
  },
  async recordList(collection, query, session) {
    assert.equal(collection, "repairs");
    assert.equal(session, cookie);
    if (query === "next") return { items: [], nextCursor: null };
    if (query !== undefined) {
      assert.deepEqual(query, {
        where: { estimate: { gt: 100 } },
        orderBy: { estimate: "desc" },
        limit: 1,
      });
      return { items: [record], nextCursor: null };
    }
    return { items: [record], nextCursor: "next" };
  },
};

const { repairs } = createClient(config, runtime, { cookie }).account;

await test("the paid handler gets one checkout write without inheriting the rider's private reads", async () => {
  const subscriptions = defineSite(config, [
    on("checkout.paid", async ({ checkout, site }) => {
      const saved = await site.account.repairs.createIfAbsent(checkout.id, { bike: "Tourer" });
      assert.deepEqual(saved, { status: "saved", record });
      assert.equal(await site.account.repairs.get(record.id), null);
    }),
  ]);
  await runJob(
    subscriptions,
    { PAKSHI: runtime },
    {
      kind: "checkout.paid",
      version: 1,
      attempt: 1,
      deliveryId: "repair-1",
      checkout: { id: "paid-1", offer: "service", recipientId: "customer-ada", resources: [] },
      async createIfAbsent(collection, key, values) {
        if (collection !== "repairs" || key !== "paid-1" || values.bike !== "Tourer")
          return { status: "forbidden" };
        return { status: "saved", record };
      },
    },
  );
});

await test("a site can check the estimate and submit the version the rider reviewed", async () => {
  const created = await repairs.createIfAbsent("first", { bike: "Tourer" });
  assert.equal(created.status, "saved");
  const reviewed = await repairs.get(created.record.id);
  assert.equal(reviewed?.values.estimate, 125);
  const result = await repairs.update(reviewed.id, {
    ifVersion: reviewed.version,
    changes: { acknowledged: "2028-03-05" },
  });
  assert.deepEqual(result, { status: "conflict" });
});

await test("private lists accept a query and retain the original cursor call", async () => {
  const page = await repairs.list({
    where: { estimate: { gt: 100 } },
    orderBy: { estimate: "desc" },
    limit: 1,
  });
  assert.deepEqual(page?.items, [record]);
  const first = await repairs.list();
  assert(first?.nextCursor);
  assert.deepEqual(await repairs.list(first.nextCursor), { items: [], nextCursor: null });
});

await test("undefined fields and range bounds cannot disappear when a query is encoded", async () => {
  // @ts-expect-error Omitting the filter object must be deliberate.
  await assert.rejects(repairs.list({ where: undefined }), /filters.*undefined/u);
  // @ts-expect-error JavaScript can pass undefined instead of a bike.
  await assert.rejects(repairs.list({ where: { bike: undefined } }), /bike.*undefined/u);
  const estimate = { gt: 10, lt: undefined };
  Object.setPrototypeOf(estimate, null);
  const query = { where: { estimate } };
  Object.setPrototypeOf(query, null);
  // @ts-expect-error Losing the upper bound would select more records than requested.
  await assert.rejects(repairs.list(query), /estimate.*undefined/u);
});
