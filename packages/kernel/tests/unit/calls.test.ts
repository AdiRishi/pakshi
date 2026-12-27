import { decodeInput } from "@repo/module/contract";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { webhooks } from "../../src/contract.ts";

it("identifies an unexpected field in a webhook request", () => {
  const send = decodeInput(webhooks.operations.send.input);
  const request = send({ webhook: "warehouse", body: { parcel: "tea" }, once: null, retries: 3 });
  expect(Effect.runSync(Effect.flip(request))).toMatchObject({
    code: "invalid",
    message: expect.stringContaining("retries"),
  });
});
