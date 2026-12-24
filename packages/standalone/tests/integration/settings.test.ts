import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { bundle, email, forms, media, seal } from "@repo/cloudflare-account";
import { rollback } from "@repo/standalone";

import { account, refuse } from "./host.ts";

const sender = { PAKSHI_EMAIL_FROM: "walks@example.com" };
const desk = { PAKSHI_FORMS_FRONT_DESK_EMAIL: "desk@example.com" };
const duty = { PAKSHI_FORMS_DUTY_EMAIL: "duty@example.com" };
const enquiries = (page: string, notify?: string) =>
  seal(page, { modules: [email, forms(notify === undefined ? {} : { notify })] });

await test("a refused value changes nothing and is not kept", async (context) => {
  const { publish, page, call } = await account(context);
  // It keeps its first account until an operator closes that one.
  writeFileSync(
    "merchant.ts",
    `import { Database, defineModule, Environment, InvalidRelease, operation, Secrets } from "@pakshi/runtime";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
const Account = Schema.String.check(Schema.isPattern(/^acct-/u));
export default defineModule({
  name: "merchant",
  options: Schema.Struct({}),
  migrations: [["CREATE TABLE merchant_accounts (id TEXT PRIMARY KEY) STRICT"]],
  make: Effect.fnUntraced(function* () {
    const { db, batch } = yield* Database;
    const { mode } = yield* Environment;
    const account = mode === "simulated"
      ? "test"
      : yield* (yield* Secrets).get("ACCOUNT", Account, "an account that starts with acct-");
    return {
      site: { account: operation(Schema.Null, Schema.String, () => Effect.succeed(account)) },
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
  await publish(build("calendar"), { PAKSHI_MERCHANT_ACCOUNT: "acct-north" });
  for (const [value, refusal] of [
    ["north", /Set PAKSHI_MERCHANT_ACCOUNT to an account that starts with acct-/u],
    ["acct-south", /Account acct-north has an open payment/u],
  ] as const) {
    await assert.rejects(publish(build("map"), { PAKSHI_MERCHANT_ACCOUNT: value }), refusal);
    assert.equal(await page(), "calendar");
  }
  await publish(build("map"), {});
  assert.equal(await call("merchant/account"), "acct-north");
});

await test("a renamed destination keeps its old setting until no running release needs it", async (context) => {
  const { publish, open, page, call } = await account(context);
  const works = async (name: string) => {
    assert.equal(await page(), name);
    assert.partialDeepStrictEqual(await call("forms/get", {}, "walk"), { revision: 1 });
  };
  await publish(enquiries("calendar", "front-desk"), { ...sender, ...desk });
  const next = enquiries("map", "duty");
  const accept = refuse(context, "/schema/begin");
  await assert.rejects(publish(next, duty), /Refused/u);
  accept();
  await works("calendar");
  const cleared = { PAKSHI_FORMS_FRONT_DESK_EMAIL: "" };
  await assert.rejects(
    publish(next, cleared),
    /The live release still has to run.*PAKSHI_FORMS_FRONT_DESK_EMAIL/su,
  );
  await publish(next, {});
  await works("map");
  await publish(next, cleared);
  await assert.rejects(
    rollback({ ...bundle, settings: {} }, open),
    /Set PAKSHI_FORMS_FRONT_DESK_EMAIL/u,
  );
});

await test("a site's own settings reach its pages, and never its build", async (context) => {
  const { publish, open, page } = await account(context);
  const clinic = { modules: [media] };
  const contact = "+441632960123";
  const texts = seal("texts", clinic, {
    settings: { SMS_KEY: "text", SMS_URL: "url" },
    source: [{ path: "src/sms.ts", bytes: Buffer.from(`const from = "${contact}"`) }],
  });
  await assert.rejects(publish(texts, {}), (error: Error) => {
    assert.match(error.message, /Set PAKSHI_SITE_SMS_KEY/u);
    assert.match(error.message, /Set PAKSHI_SITE_SMS_URL/u);
    return true;
  });
  const url = { PAKSHI_SITE_SMS_URL: "https://sms.example/send" };
  await assert.rejects(
    publish(texts, { ...url, PAKSHI_SITE_SMS_KEY: contact }),
    /src\/sms\.ts contains the value of PAKSHI_SITE_SMS_KEY/u,
  );
  await publish(texts, { ...url, PAKSHI_SITE_SMS_KEY: "key-one-3f9a81" });
  assert.equal(await page("/setting/SMS_KEY"), "key-one-3f9a81");
  await publish(seal("no-texts", clinic), {});
  assert.equal(await page("/setting/SMS_KEY"), "none");
  // The build is already published, so refusing it now would only block the rollback.
  await rollback({ ...bundle, settings: { PAKSHI_SITE_SMS_KEY: contact } }, open);
  assert.equal(await page("/setting/SMS_KEY"), contact);
  assert.equal(await page("/setting/SMS_URL"), "https://sms.example/send");
});
