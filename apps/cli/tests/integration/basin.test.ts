import { accountId } from "@repo/testing/cloudflare";
import { expect, it } from "vitest";

import { openFolder } from "../run-command.ts";

const fixture = new URL("../basin-cloudflare.ts", import.meta.url).href;
const account = "1".repeat(32);
const worker = "pakshi-host-club-state";

it("previews independent Basin installations for a host and a standalone site with the same name", async ({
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
  const plan = async (flag: string) => {
    const result = await folder.pakshi(
      "basin",
      "plan",
      "--account",
      accountId,
      flag,
      "club",
      "--json",
    );
    expect(result.code).toBe(0);
    return JSON.parse(result.stdout);
  };
  expect(await plan("--host")).toMatchObject({
    account: accountId,
    worker,
    bucket: "pakshi-host-club-visits",
    stream: "pakshi_host_club_visits",
    changes: { bucket: "create", stream: "create" },
    command: `pakshi basin apply --account ${accountId} --host club --confirm ${worker}`,
  });
  expect(await plan("--site")).toMatchObject({
    worker: "pakshi-site-club-state",
    bucket: "pakshi-site-club-visits",
    stream: "pakshi_site_club_visits",
  });
});

it.for([
  ["older", "apply", "pakshi basin upgrade"],
  ["newer", "upgrade", "Update @pakshi/cli"],
  ["unrelated", "upgrade", "already in use"],
  ["missing", "destroy", "no state Worker"],
] as const)(
  "refuses %s state before the installer can change anything",
  async ([scenario, operation, reason], { onTestFinished }) => {
    const folder = await openFolder(onTestFinished, {
      NODE_OPTIONS: `--import ${fixture}`,
      CLOUDFLARE_API_TOKEN: "fixture",
      SCENARIO: scenario,
    });
    const result = await folder.pakshi(
      "basin",
      operation,
      "--account",
      account,
      "--host",
      "club",
      "--confirm",
      worker,
    );
    expect(result).toMatchObject({ code: 1, stderr: expect.stringContaining(reason) });
    await expect(folder.read("unexpected")).rejects.toThrow("ENOENT");
  },
);

it("refuses to destroy a host with confirmation for a standalone site", async ({
  onTestFinished,
}) => {
  const { pakshi } = await openFolder(onTestFinished);
  const result = await pakshi(
    "basin",
    "destroy",
    "--host",
    "club",
    "--account",
    account,
    "--confirm",
    "pakshi-site-club-state",
  );
  expect(result).toMatchObject({ code: 1, stderr: expect.stringContaining("without --confirm") });
});
