import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

it("reclaims forgotten pre-upgrade runs before admitting a deferred workflow", async () => {
  const usage = env.USAGE.getByName("walks");
  await runInDurableObject(usage, (_, state) => {
    const { sql } = state.storage;
    sql.exec("CREATE TABLE runs (id TEXT PRIMARY KEY)");
    sql.exec(
      "WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i < 2000) INSERT INTO runs SELECT 'walks_' || i FROM ids",
    );
  });
  const workflows = exports.Workflows({ props: { project: "walks" } });
  await workflows.createBatch({ instances: [{ id: "late", params: {} }] });
  expect((await env.BUILDS.list({ prefix: "slots/" })).objects).toHaveLength(0);
  await runDurableObjectAlarm(usage);
  expect((await env.BUILDS.list({ prefix: "slots/" })).objects).toHaveLength(1);
});
