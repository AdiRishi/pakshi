import assert from "node:assert/strict";
import { test } from "node:test";

import { cloudflareToken } from "../../src/index.ts";

const accountId = "12345678901234567890123456789012";
process.env.CLOUDFLARE_API_TOKEN = "test-token";
process.env.CLOUDFLARE_ACCOUNT_ID = accountId;

await test("a token configured for another account cannot publish", async () => {
  const other = "abcdefabcdefabcdefabcdefabcdefab";
  assert.equal(await cloudflareToken(accountId), "test-token");
  await assert.rejects(cloudflareToken(other), /credentials target account/u);
});
