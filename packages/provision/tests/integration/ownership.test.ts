import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import * as Schema from "effect/Schema";

import {
  cloudflareToken,
  installedStorage,
  provisionBuckets,
  provisionDatabase,
} from "../../src/index.ts";

const accountId = "12345678901234567890123456789012";
const name = "weekend-walks";
process.env.CLOUDFLARE_API_TOKEN = "test-token";
process.env.CLOUDFLARE_ACCOUNT_ID = accountId;

await test("a token configured for another account cannot publish or provision", async () => {
  using state = mkdtempDisposableSync(join(tmpdir(), "pakshi-"));
  const other = "abcdefabcdefabcdefabcdefabcdefab";
  assert.equal(await cloudflareToken(accountId), "test-token");
  await assert.rejects(cloudflareToken(other), /credentials target account/u);
  await assert.rejects(
    provisionDatabase({ name, accountId: other, stateDirectory: state.path }),
    /credentials target account/u,
  );
});

await test("a matching D1 name does not establish ownership", async (t) => {
  using state = mkdtempDisposableSync(join(tmpdir(), "pakshi-"));
  const occupied: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.protocol === "data:") return new Response();
    assert.equal(url.pathname, `/client/v4/accounts/${accountId}/d1/database`);
    assert.equal(request.method, "GET");
    return Response.json({
      success: true,
      errors: [],
      messages: [],
      result: [
        { name: url.searchParams.get("name"), uuid: "e91bdbb3-7cfe-47c7-bdc6-02541bc28718" },
      ],
    });
  };
  t.mock.method(globalThis, "fetch", occupied);
  await assert.rejects(
    provisionDatabase({ name, accountId, stateDirectory: state.path }),
    /Refusing to adopt/u,
  );
});

await test("an existing R2 bucket cannot become another site's media library", async (t) => {
  using state = mkdtempDisposableSync(join(tmpdir(), "pakshi-"));
  const occupied: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.protocol === "data:") return new Response();
    assert.ok(url.pathname.startsWith(`/client/v4/accounts/${accountId}/r2/buckets/`));
    assert.equal(request.method, "GET");
    return Response.json({
      success: true,
      errors: [],
      messages: [],
      result: { name: url.pathname.split("/").at(-1), jurisdiction: "default", location: "APAC" },
    });
  };
  t.mock.method(globalThis, "fetch", occupied);
  await assert.rejects(
    provisionBuckets({ name, accountId, stateDirectory: state.path }, { media: { id: "media" } }),
    /Refusing to adopt/u,
  );
});

await test("the host can recover each site's private upload bucket independently of Media", async (t) => {
  using state = mkdtempDisposableSync(join(tmpdir(), "pakshi-"));
  const target = { name, accountId, stateDirectory: state.path };
  const buckets = new Set<string>();
  const resource = Schema.decodeUnknownSync(Schema.Struct({ name: Schema.NonEmptyString }));
  const provider: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.protocol === "data:") return new Response();
    const path = url.pathname.replace(`/client/v4/accounts/${accountId}`, "");
    const success = (result: Schema.Json) =>
      Response.json({ success: true, errors: [], messages: [], result });
    if (path === "/d1/database") {
      if (request.method === "GET") return success([]);
      const result = resource(await request.json());
      return success({ name: result.name, uuid: "e91bdbb3-7cfe-47c7-bdc6-02541bc28718" });
    }
    if (path === "/r2/buckets" && request.method === "POST") {
      const result = resource(await request.json());
      buckets.add(result.name);
      return success({ name: result.name, jurisdiction: "default", location: "APAC" });
    }
    assert.equal(request.method, "GET");
    if (path.endsWith("/domains/custom")) return success({ domains: [] });
    if (path.endsWith("/domains/managed")) return success({ enabled: false });
    if (path.endsWith("/lifecycle")) return success({ rules: [] });
    if (path.endsWith("/cors")) return success({ rules: [] });
    assert.match(path, /^\/r2\/buckets\/[a-z0-9-]+$/);
    return Response.json(
      { success: false, errors: [{ code: 10006, message: "No such bucket" }] },
      { status: 404 },
    );
  };
  t.mock.method(globalThis, "fetch", provider);
  const { databaseId } = await provisionDatabase(target);
  const plain = {
    forms: {
      id: "forms",
      definitions: { contact: { controls: ["text"], required: {}, initialQuestions: [] } },
    },
  } as const;
  assert.deepEqual(await provisionBuckets(target, plain), {});
  assert.equal(buckets.size, 0);
  const config = {
    media: { id: "media" },
    payments: { id: "payments", offers: {}, returnPath: "/paid", presentation: "hosted" },
    forms: {
      id: "forms",
      definitions: {
        ...plain.forms.definitions,
        registration: { controls: ["file"], required: {}, initialQuestions: [] },
      },
    },
  } as const;
  const storage = await provisionBuckets(target, config);
  assert.ok(storage.mediaBucketName && buckets.has(storage.mediaBucketName));
  assert.ok(storage.formFilesBucketName && buckets.has(storage.formFilesBucketName));
  assert.ok(storage.paymentBucketName && buckets.has(storage.paymentBucketName));
  assert.equal(new Set(Object.values(storage)).size, 3);
  assert.deepEqual(await installedStorage(target, config), { databaseId, ...storage });
  assert.deepEqual(await installedStorage(target, { forms: config.forms }), {
    databaseId,
    formFilesBucketName: storage.formFilesBucketName,
  });
  assert.deepEqual(await installedStorage(target, plain), { databaseId });
});
