import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";

import { seal, seats, vault, writeSeats, writeVault } from "@repo/cloudflare-account";
import { workflowBundle } from "@repo/release-format";
import * as Schema from "effect/Schema";

import { account } from "./host.ts";

/** A workflow that waits for approval and then returns what `result` says. */
const waiting = (name: string, result: string) =>
  workflowBundle(
    name,
    Buffer.from(`import { WorkflowEntrypoint } from "cloudflare:workers";
    export class SiteWorkflow extends WorkflowEntrypoint {
      async run({ payload }, step) {
        const { RUNTIME, PAKSHI_SITE_SMS_KEY: key } = this.env;
        const call = (module, operation) =>
          RUNTIME.workflowInvoke(payload, { module, operation, input: null });
        const input = await RUNTIME.workflowInput(payload);
        await step.waitForEvent("Approve", { type: "approval", timeout: "7 days" });
        return ${result};
      }
    }`),
  );
const readRun = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }));

type Site = Awaited<ReturnType<typeof account>>;
const runs = ({ staffApi, expectRun }: Site) => ({
  start: async (name: string, key: string) => {
    const body = JSON.stringify({ name, key, input: key });
    return readRun(await (await staffApi("/workflows", { method: "POST", body })).json()).id;
  },
  approve: async (id: string) => {
    const body = JSON.stringify({ type: "approval", payload: true });
    await staffApi(`/workflows/${id}/signals`, { method: "POST", body });
    return expectRun(id);
  },
});

await test("an open workflow run keeps its code and modules through later releases, with the current settings", async (context) => {
  const site = await account(context);
  const { start, approve } = runs(site);
  writeSeats();
  writeVault();
  const settings = { SMS_KEY: "text" } as const;
  const long = waiting(
    "booking",
    '{ hours: 48, free: await call("seats", "free"), token: await call("vault", "read"), key }',
  );
  const short = waiting("booking", "{ hours: 24, input }");
  await site.publish(
    seal("seated", { modules: [vault, seats(8)] }, { workflows: [long], settings }),
    { PAKSHI_VAULT_TOKEN: "key-old", PAKSHI_SITE_SMS_KEY: "sms-one-3f9a81" },
  );
  const early = await start("booking", "early");
  rmSync("seats.ts");
  await site.publish(seal("standing", { modules: [vault] }, { workflows: [short] }), {
    PAKSHI_VAULT_TOKEN: "key-new",
    PAKSHI_SITE_SMS_KEY: "sms-two-77c204",
  });
  const later = await start("booking", "later");
  // The release that the first run started with is neither live nor the previous one any more.
  await site.publish(seal("news", { modules: [vault] }), {});
  assert.deepEqual(await approve(early), {
    hours: 48,
    free: 8,
    token: "key-new",
    key: "sms-two-77c204",
  });
  assert.deepEqual(await approve(later), { hours: 24, input: "later" });
});
