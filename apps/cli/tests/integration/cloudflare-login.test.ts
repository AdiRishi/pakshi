import { join } from "node:path";

import { accountId, fakeAccount } from "@repo/testing/cloudflare";
import { expect, it } from "vitest";

import { openFolder, type OnFinish } from "../run-command.ts";

async function computer(onTestFinished: OnFinish, profile: string) {
  const env: NodeJS.ProcessEnv = { NODE_OPTIONS: "--import ./account.mjs" };
  const folder = await openFolder(onTestFinished, env);
  const whoami = {
    authenticated: true,
    tokenValid: true,
    authSource: `OAuth token from ${join(folder.path, profile)}`,
    expiresAt: "2030-01-01T00:00:00Z",
  };
  await folder.write(
    "account.mjs",
    `
    import { fakeAccount } from "${import.meta.resolve("@repo/testing/cloudflare")}";
    if (process.argv.includes("whoami")) {
      console.log(JSON.stringify(${JSON.stringify(whoami)}));
      process.exit(0);
    }
    globalThis.fetch = fakeAccount().fetch;
  `,
  );
  const plan = () =>
    folder.pakshi("basin", "plan", "--account", accountId, "--site", "club", "--json");
  return { env, plan, write: folder.write };
}

it("explains how to use a token with an encrypted cf profile and accepts it on retry", async ({
  onTestFinished,
}) => {
  const { env, plan, write } = await computer(onTestFinished, "default.enc");
  await write("default.json", JSON.stringify({ oauth_token: fakeAccount().token }));
  const attempt = await plan();
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({
    error: {
      code: "SignInNeeded",
      message: expect.stringMatching(/encrypted.*CLOUDFLARE_API_TOKEN/u),
    },
  });
  expect(attempt.stdout).not.toMatch(/cf auth login|default\.enc|no-use-keyring/u);

  env.CLOUDFLARE_API_TOKEN = fakeAccount().token;
  expect((await plan()).code).toBe(0);
});

it("uses the readable profile selected by cf for this directory", async ({ onTestFinished }) => {
  const { plan, write } = await computer(onTestFinished, "team.json");
  await write("team.json", JSON.stringify({ oauth_token: fakeAccount().token }));
  expect((await plan()).code).toBe(0);
});
