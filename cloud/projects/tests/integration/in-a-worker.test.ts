import { expect, it } from "vitest";

import { openCloud } from "../../src/index.ts";
import { installation } from "../installation.ts";

it("works in a Worker, where the Cloud site has it", async () => {
  const cloud = openCloud({
    installation,
    account: "0123456789abcdef0123456789abcdef",
    token: "token",
    masterSecret: "master",
    bucketKeys: { id: "key", secret: "secret" },
    // R2 has no trace of the name, and neither has any namespace.
    fetch: async (input, init) =>
      new URL(new Request(input, init).url).hostname.endsWith(".r2.cloudflarestorage.com")
        ? new Response(null, { status: 404 })
        : Response.json({ success: true, errors: [], result: { script: null } }),
  });
  expect(await cloud.isNameTaken("walks")).toEqual({ status: "done", isTaken: false });
});
