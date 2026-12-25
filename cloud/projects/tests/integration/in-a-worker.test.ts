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
    fetch: async () => Response.json({ success: true, errors: [], result: { script: null } }),
  });
  expect(await cloud.isNameTaken("walks")).toBe(false);
});
