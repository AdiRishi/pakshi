import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { cloudflareToken, provisionDatabase, provisionMedia } from "../../src/index.ts";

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
    provisionMedia({ name, accountId, stateDirectory: state.path }),
    /Refusing to adopt/u,
  );
});
