import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { workflowBundle } from "@repo/release-format";
import { rollback } from "@repo/standalone";
import * as Schema from "effect/Schema";

import {
  account,
  bundle,
  email,
  forms,
  media,
  onEachHost,
  refuse,
  seal,
  vault,
  writeVault,
} from "./host.ts";
import { selling } from "./shop.ts";

const sender = { PAKSHI_EMAIL_FROM: "walks@example.com" };
const desk = { PAKSHI_FORMS_FRONT_DESK_EMAIL: "desk@example.com" };
const duty = { PAKSHI_FORMS_DUTY_EMAIL: "duty@example.com" };
const enquiries = (page: string, notify?: string) =>
  seal(page, { modules: [email, forms(notify === undefined ? {} : { notify })] });

await onEachHost(
  "a malformed value stops a deployment before the live site changes",
  async (context, account) => {
    const { publish, page, call } = await account(context);
    writeVault();
    const live = { PAKSHI_VAULT_TOKEN: "key-one" };
    await publish(seal("calendar", { modules: [vault] }), live);
    await assert.rejects(
      publish(seal("map", { modules: [vault] }), { PAKSHI_VAULT_TOKEN: "two" }),
      /Set PAKSHI_VAULT_TOKEN to a token that starts with key-/u,
    );
    assert.equal(await page(), "calendar");
    assert.equal(await call("vault/read"), "key-one");
    // The refused value was not kept.
    await publish(seal("map", { modules: [vault] }), {});
    assert.equal(await call("vault/read"), "key-one");
  },
);

await onEachHost(
  "a module can refuse a changed value because of the data it stored",
  async (context, account) => {
    const { publish, page } = await account(context);
    // It keeps its first account until an operator closes that one.
    writeFileSync(
      "merchant.ts",
      `import { Database, defineModule, Environment, InvalidRelease, operation, Secrets } from "@pakshi/runtime";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export default defineModule({
  name: "merchant",
  options: Schema.Struct({}),
  migrations: [["CREATE TABLE merchant_accounts (id TEXT PRIMARY KEY) STRICT"]],
  make: Effect.fnUntraced(function* () {
    const { db, batch } = yield* Database;
    const { mode } = yield* Environment;
    const account = mode === "simulated"
      ? "test"
      : yield* (yield* Secrets).get("ACCOUNT", Schema.NonEmptyString, "an account");
    return {
      prepare: Effect.fnUntraced(function* () {
        const [open] = yield* Effect.promise(() => db.all(sql\`SELECT id FROM merchant_accounts\`));
        if (open && open.id !== account)
          return yield* new InvalidRelease({ message: "Account " + open.id + " has an open payment." });
        return batch([db.run(sql\`INSERT OR IGNORE INTO merchant_accounts VALUES (\${account})\`)]);
      }),
    };
  }),
});`,
    );
    const build = (name: string) =>
      seal(name, { modules: [{ id: "merchant", runtime: "./merchant.ts", options: {} }] });
    await publish(build("calendar"), { PAKSHI_MERCHANT_ACCOUNT: "north" });
    await assert.rejects(
      publish(build("map"), { PAKSHI_MERCHANT_ACCOUNT: "south" }),
      /Account north has an open payment/u,
    );
    assert.equal(await page(), "calendar");
    // The refused value was not kept.
    await publish(build("map"), {});
    assert.equal(await page(), "map");
  },
);

await onEachHost(
  "a renamed destination works for the live forms while the deployment fails, and then succeeds",
  async (context, account) => {
    const { publish, page, call, operate } = await account(context);
    await publish(enquiries("calendar", "front-desk"), { ...sender, ...desk });
    const next = enquiries("map", "duty");
    await assert.rejects(publish(next, {}), /Set PAKSHI_FORMS_DUTY_EMAIL/u);
    const accept = refuse(context, "/schema/begin");
    await assert.rejects(publish(next, duty), /Refused/u);
    accept();
    assert.equal(await page(), "calendar");
    assert.partialDeepStrictEqual(await call("forms/get", {}, "walk"), { revision: 1 });
    assert.equal((await operate("forms/list")).status, 200);
    await publish(next, {});
    assert.partialDeepStrictEqual(await call("forms/get", {}, "walk"), { revision: 1 });
  },
);

await test("an open workflow run uses a key that was rotated after it started", async (context) => {
  const { publish, staffApi, expectRun } = await account(context);
  writeVault();
  const reading = workflowBundle(
    "reading",
    Buffer.from(`import { WorkflowEntrypoint } from "cloudflare:workers";
    export class SiteWorkflow extends WorkflowEntrypoint {
      async run({ payload }, step) {
        await step.waitForEvent("Approve", { type: "approval", timeout: "7 days" });
        const call = { module: "vault", operation: "read", input: null };
        return this.env.RUNTIME.workflowInvoke(payload, call);
      }
    }`),
  );
  const build = (page: string) => seal(page, { modules: [vault] }, { workflows: [reading] });
  await publish(build("calendar"), { PAKSHI_VAULT_TOKEN: "key-old" });
  const body = JSON.stringify({ name: "reading", key: "one", input: null });
  const started = await staffApi("/workflows", { method: "POST", body });
  const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
    await started.json(),
  );
  await publish(build("map"), { PAKSHI_VAULT_TOKEN: "key-new" });
  await staffApi(`/workflows/${id}/signals`, {
    method: "POST",
    body: JSON.stringify({ type: "approval", payload: true }),
  });
  assert.equal(await expectRun(id), "key-new");
});

await onEachHost(
  "an empty value clears a setting once no running release needs it",
  async (context, account) => {
    const { publish, open } = await account(context);
    const cleared = { PAKSHI_FORMS_FRONT_DESK_EMAIL: "" };
    await publish(enquiries("calendar", "front-desk"), { ...sender, ...desk });
    await assert.rejects(
      publish(enquiries("map"), cleared),
      /The live release still has to run.*PAKSHI_FORMS_FRONT_DESK_EMAIL/su,
    );
    await publish(enquiries("map"), {});
    await publish(enquiries("list"), cleared);
    const restore = (settings: Record<string, string>) =>
      rollback({ ...bundle, settings, buildId: enquiries("calendar", "front-desk").id }, open);
    await assert.rejects(restore({}), /Set PAKSHI_FORMS_FRONT_DESK_EMAIL/u);
    await restore(desk);
  },
);

await onEachHost(
  "a rollback after a failed key rotation keeps the new key",
  async (context, account, hosting) => {
    const { publish, open, page, call } = await account(context);
    writeVault();
    const build = (name: string) => seal(name, { modules: [vault] });
    await publish(build("calendar"), { PAKSHI_VAULT_TOKEN: "key-old" });
    await publish(build("map"), {});
    const accept = refuse(context, "/schema/begin");
    await assert.rejects(publish(build("list"), { PAKSHI_VAULT_TOKEN: "key-new" }), /Refused/u);
    accept();
    // A new Runtime takes over the live site before the pages change, unless a route switches both.
    assert.equal(await call("vault/read"), hosting === "routed" ? "key-old" : "key-new");
    await rollback({ ...bundle, settings: {} }, open);
    assert.equal(await page(), "calendar");
    assert.equal(await call("vault/read"), "key-new");
  },
);

await onEachHost(
  "a rollback after a destination was renamed still has the old one",
  async (context, account) => {
    const { publish, open, page, call } = await account(context);
    await publish(enquiries("calendar", "front-desk"), { ...sender, ...desk });
    await publish(enquiries("map", "duty"), duty);
    await rollback({ ...bundle, settings: {} }, open);
    assert.equal(await page(), "calendar");
    assert.partialDeepStrictEqual(await call("forms/get", {}, "walk"), { revision: 1 });
  },
);

await onEachHost(
  "a site with the test merchant cannot switch to production",
  async (context, account) => {
    const { publish, page } = await account(context);
    await publish(seal("shop", selling(500)));
    await assert.rejects(
      publish(enquiries("calendar"), sender),
      /The live release still has to run.*cannot take real payments yet/su,
    );
    assert.equal(await page(), "shop");
  },
);

const texts = { settings: { SMS_KEY: "text", SMS_URL: "url" } } as const;
const sms = {
  PAKSHI_SITE_SMS_KEY: "key-one-3f9a81",
  PAKSHI_SITE_SMS_URL: "https://sms.example/send",
};
const clinic = { modules: [media] };

await onEachHost(
  "a site's own settings reach its pages, and stay for a checkout that doesn't know them",
  async (context, account) => {
    const { publish, open, page } = await account(context);
    await publish(seal("calendar", clinic), {});
    await assert.rejects(publish(seal("texts", clinic, texts), {}), (error: Error) => {
      assert.match(error.message, /Set PAKSHI_SITE_SMS_KEY/u);
      assert.match(error.message, /Set PAKSHI_SITE_SMS_URL/u);
      return true;
    });
    const unsuitable = { ...sms, PAKSHI_SITE_SMS_URL: "sms.example" };
    await assert.rejects(publish(seal("texts", clinic, texts), unsuitable), /SMS_URL/u);
    assert.equal(await page(), "calendar");
    await publish(seal("texts", clinic, texts), sms);
    assert.equal(await page("/setting/SMS_KEY"), sms.PAKSHI_SITE_SMS_KEY);
    await publish(seal("texts-again", clinic, texts), {});
    assert.equal(await page("/setting/SMS_KEY"), sms.PAKSHI_SITE_SMS_KEY);
    await publish(seal("no-texts", clinic), {});
    assert.equal(await page("/setting/SMS_KEY"), "none");
    await rollback({ ...bundle, settings: { PAKSHI_SITE_SMS_KEY: "key-two-77c204" } }, open);
    assert.equal(await page(), "texts-again");
    assert.equal(await page("/setting/SMS_KEY"), "key-two-77c204");
  },
);

await onEachHost(
  "a new build may not contain a setting's value, but a rollback cannot be blocked by it",
  async (context, account) => {
    const { publish, open, page } = await account(context);
    const contact = "+441632960123";
    const own = { settings: { SMS_FROM: "text" } } as const;
    const source = [{ path: "src/sms.ts", bytes: Buffer.from(`const from = "${contact}"`) }];
    const exposed = seal("contact", clinic, { ...own, source });
    await assert.rejects(
      publish(exposed, { PAKSHI_SITE_SMS_FROM: contact }),
      /src\/sms\.ts contains the value of PAKSHI_SITE_SMS_FROM/u,
    );
    await publish(exposed, { PAKSHI_SITE_SMS_FROM: "+441632960999" });
    await publish(seal("texts", clinic, own), {});
    await rollback({ ...bundle, settings: { PAKSHI_SITE_SMS_FROM: contact } }, open);
    assert.equal(await page(), "contact");
  },
);

await test("a workflow reads the site's settings, also after a release that no longer has them", async (context) => {
  const { publish, staffApi, expectRun, page } = await account(context);
  const texting = workflowBundle(
    "texting",
    Buffer.from(`import { WorkflowEntrypoint } from "cloudflare:workers";
    export class SiteWorkflow extends WorkflowEntrypoint {
      async run(_, step) {
        await step.waitForEvent("Approve", { type: "approval", timeout: "7 days" });
        return this.env.PAKSHI_SITE_SMS_KEY;
      }
    }`),
  );
  const { settings } = texts;
  await publish(seal("texts", clinic, { settings, workflows: [texting] }), sms);
  const body = JSON.stringify({ name: "texting", key: "one", input: null });
  const started = await staffApi("/workflows", { method: "POST", body });
  const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
    await started.json(),
  );
  const next = seal("no-texts", clinic);
  await assert.rejects(
    publish(next, { PAKSHI_SITE_SMS_KEY: "" }),
    /The live release still has to run.*PAKSHI_SITE_SMS_KEY/su,
  );
  assert.equal(await page(), "texts");
  await publish(next, { PAKSHI_SITE_SMS_KEY: "key-two-77c204" });
  await staffApi(`/workflows/${id}/signals`, {
    method: "POST",
    body: JSON.stringify({ type: "approval", payload: true }),
  });
  assert.equal(await expectRun(id), "key-two-77c204");
});
