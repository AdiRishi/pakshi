import { addedModulesFile } from "@repo/definition/hosting";
import { accountId } from "@repo/testing/cloudflare";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { openFolder, writeBuild } from "../run-command.ts";

const reviewOf = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ review: Schema.NonEmptyString })),
);

it("accepts the reviewed files on another standalone target and refuses changed modules", async ({
  onTestFinished,
}) => {
  const folder = await openFolder(onTestFinished, { NODE_OPTIONS: "--import ./account.mjs" });
  await folder.write(
    "account.mjs",
    `
    import { fakeAccount } from "${import.meta.resolve("@repo/testing/cloudflare")}";
    const account = fakeAccount();
    globalThis.fetch = account.fetch;
    process.env.CLOUDFLARE_API_TOKEN = account.token;
  `,
  );
  await folder.write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  const target = (name: string) =>
    folder.write("pakshi.json", JSON.stringify({ account: accountId, name }));
  await target("school-test");
  await writeBuild(folder);
  const plan = await folder.pakshi("deploy", "--prebuilt", "--dry-run", "--json");
  expect(plan.code).toBe(0);
  const { review } = reviewOf(plan.stdout);
  await target("school");
  const production = await folder.pakshi("deploy", "--reviewed", review, "--dry-run");
  expect(production.code).toBe(0);
  expect(production.stdout).toContain(review);

  await folder.write(".cloudflare/output/v1/" + addedModulesFile, "export default {}");
  const changed = await folder.pakshi("deploy", "--reviewed", review, "--json");
  expect(changed.code).toBe(1);
  expect(JSON.parse(changed.stdout)).toMatchObject({
    error: { code: "Refused", message: expect.stringContaining("--dry-run") },
  });
});
