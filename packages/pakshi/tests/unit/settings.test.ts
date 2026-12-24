import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";

import { defineSite, schedule } from "pakshi";
import { createClient, runSiteCall, type RuntimeBinding } from "pakshi/server";

const PAKSHI: RuntimeBinding = {
  invoke: async () => null,
  request: async () => new Response(null, { status: 404 }),
};
const seen: string[] = [];
const config = defineSite(
  { settings: { SMS_KEY: "text", SMS_URL: "url", SMS_LIMIT: "integer", SMS_ON: "boolean" } },
  [
    schedule({
      name: "reminders",
      cron: "0 9 * * *",
      timezone: "Europe/London",
      run: ({ site }) => void seen.push(site.settings.SMS_KEY),
    }),
  ],
);
const env = {
  PAKSHI,
  PAKSHI_SITE_SMS_KEY: "key-for-tests",
  PAKSHI_SITE_SMS_URL: "https://sms.example/send?from=clinic",
  PAKSHI_SITE_SMS_LIMIT: "200",
  PAKSHI_SITE_SMS_ON: "false",
};

await test("site code and jobs read each setting in its declared type", async () => {
  const { SMS_KEY, SMS_URL, SMS_LIMIT, SMS_ON } = createClient(config, env).settings;
  assert.deepEqual(
    [SMS_KEY, SMS_URL, SMS_LIMIT, SMS_ON],
    ["key-for-tests", "https://sms.example/send?from=clinic", 200, false],
  );
  await runSiteCall(config, env, {
    handler: "schedule:reminders",
    input: { id: "one", attempt: 1, scheduledAt: "2027-01-04T09:00:00.000Z", manual: true },
  });
  assert.deepEqual(seen, ["key-for-tests"]);
});

await test("a missing or malformed setting is named without its value when it is read", () => {
  const incomplete = { PAKSHI, PAKSHI_SITE_SMS_LIMIT: "2oo" };
  const { settings } = createClient(config, incomplete);
  assert.throws(() => settings.SMS_KEY, /PAKSHI_SITE_SMS_KEY/u);
  assert.throws(
    () => settings.SMS_LIMIT,
    (error: Error) =>
      /PAKSHI_SITE_SMS_LIMIT/u.test(error.message) && !error.message.includes("2oo"),
  );
});

await test("logging or serialising the client leaves the values out", () => {
  const site = createClient(config, env);
  for (const text of [JSON.stringify(site), inspect(site, { depth: null, showHidden: true })])
    assert.ok(!text.includes("key-for-tests"));
});

await test("a name that an operator could not set is refused", () => {
  for (const name of ["smsKey", "SMS-KEY", "1SMS", ""])
    assert.throws(() => defineSite({ settings: { [name]: "text" } }), /in capitals/u);
});

await test("a type that does not exist is refused with the ones that do", () => {
  // SAFETY: The config is loaded without a type check, so any text can arrive here.
  const settings = JSON.parse('{ "SMS_KEY": "secret" }') as { SMS_KEY: "text" };
  assert.throws(
    () => defineSite({ settings }),
    /SMS_KEY[\s\S]*secret[\s\S]*text, url, integer or boolean/u,
  );
});
