import { expect, it } from "vitest";

import { openShop } from "../shop.ts";

/** The clock of these tests begins here, and goes on a little with each wait. */
const now = Date.UTC(2027, 0, 1);
const minute = 60_000;
const request = { what: "Request", request: "8f2c41", level: "info", status: 200, ms: 19 };

function shopWithLogs() {
  const shop = openShop();
  shop.account.workers.set("shop-runtime", {
    name: "shop-runtime",
    tags: ["pakshi:shop"],
    versions: [],
    deployments: [],
    unsettled: 0,
    subdomain: { enabled: true, previews_enabled: false },
  });
  return shop;
}

it("reports failures on both Workers and isolates a request from other sites", async () => {
  const shop = shopWithLogs();
  const { logs } = shop.account;
  const call = {
    level: "error",
    what: "A call failed",
    request: "8f2c41",
    operation: "records.open",
    release: 3,
    error: "SqlError < ConstraintError",
    at: ["records.open (worker.js:118:2204)", "deeper"],
  };
  const handler = {
    level: "error",
    what: "A handler failed",
    request: "77aa",
    handler: "job:tidy",
    module: "shop",
    doing: "accounts.erased",
    error: "TypeError",
    at: ["run (book.ts:14:3)"],
    message: "The list of rooms is empty.",
  };
  logs.push(
    { at: now - 3 * 24 * 60 * minute, worker: "shop", source: handler },
    { at: now - 5 * minute, worker: "shop-runtime", source: call },
    { at: now - 5 * minute + 1, worker: "shop-runtime", source: request },
    { at: now - 5 * minute, worker: "another", source: call },
    // Cloudflare writes this one if the site has traces.
    { at: now - minute, worker: "shop", source: { level: "error", name: "GET" }, isSpan: true },
  );

  const { failures, ...counted } = await shop.failures();
  expect(counted).toEqual({ total: 2, hours: 168 });
  expect(await shop.failures(1)).toMatchObject({
    failures: [{ request: "8f2c41" }],
    total: 1,
    hours: 1,
  });
  expect(failures).toEqual([
    {
      at: now - 5 * minute,
      by: "pakshi",
      isFailure: true,
      what: "A call failed",
      request: "8f2c41",
      operation: "records.open",
      module: null,
      kind: "SqlError < ConstraintError",
      place: "records.open (worker.js:118:2204)",
      message: null,
      ended: null,
    },
    {
      at: now - 3 * 24 * 60 * minute,
      by: "site",
      isFailure: true,
      what: "A handler failed",
      request: "77aa",
      operation: "job:tidy",
      module: "shop, accounts.erased",
      kind: "TypeError",
      place: "run (book.ts:14:3)",
      message: "The list of rooms is empty.",
      ended: null,
    },
  ]);
  expect(await shop.requestLines("8f2c41")).toMatchObject([
    { what: "A call failed", isFailure: true },
    { what: "Request", isFailure: false, ended: "200 in 19 ms" },
  ]);
  expect(await shop.requestLines("none")).toEqual([]);
});

it("names the permission that the sign-in needs to read the log", async () => {
  const shop = shopWithLogs();
  shop.account.access.mayReadLogs = false;
  await expect(shop.failures()).rejects.toMatchObject({
    _tag: "PermissionMissing",
    permission: "Workers Observability: Read",
  });
});

it("keeps distinct field names in a site's own error log", async () => {
  const shop = shopWithLogs();
  shop.account.logs.push({
    at: now - minute,
    worker: "shop",
    source: { level: "error", script_name: "old", scriptName: "new" },
  });
  const { failures } = await shop.failures();
  expect(failures[0]?.what).toContain('"script_name":"old"');
  expect(failures[0]?.what).toContain('"scriptName":"new"');
});
