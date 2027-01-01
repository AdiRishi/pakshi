import { expect, it, onTestFinished } from "vitest";

import { writeBuildScript, openFolder } from "../run-command.ts";

const buildThatLeavesOutput =
  'import { writeFileSync } from "node:fs"; writeFileSync("output", "built");';

it("says what to do outside a site's folder, in words and as JSON", async ({ onTestFinished }) => {
  const { pakshi } = await openFolder(onTestFinished);
  const inWords = await pakshi("deploy");
  expect(inWords).toMatchObject({ code: 1, stdout: "" });
  expect(inWords.stderr).toContain("npm create pakshi");
  const asJson = await pakshi("deploy", "--json");
  expect(asJson).toMatchObject({ code: 1, stderr: "" });
  expect(JSON.parse(asJson.stdout)).toMatchObject({ error: { code: "NoSiteHere" } });
});

it("explains how to authenticate before reading standalone status", async ({ onTestFinished }) => {
  const { pakshi, write } = await openFolder(onTestFinished);
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ account: "0".repeat(32), name: "shop" }));
  const { code, stderr } = await pakshi("status");
  expect(code).toBe(1);
  expect(stderr).toContain("CLOUDFLARE_API_TOKEN");
});

it("refuses a preview of a site that isn't on Pakshi Cloud, without a sign-in", async ({
  onTestFinished,
}) => {
  const { pakshi, write } = await openFolder(onTestFinished);
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ account: "0".repeat(32), name: "shop" }));
  const result = await pakshi("preview", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "OnlyOnCloud" } });
});

it("refuses to bind a site on Pakshi Cloud to another Worker, before it builds anything", async ({
  onTestFinished,
}) => {
  const folder = await openFolder(onTestFinished);
  const { pakshi, write, read } = folder;
  await writeBuildScript(folder, buildThatLeavesOutput);
  await write(
    "pakshi.json",
    JSON.stringify({
      origin: "https://console.example",
      cloud: "shop",
      services: { OTHER: "their-shop" },
    }),
  );
  const { code, stderr } = await pakshi("deploy");
  await expect(read("output")).rejects.toThrow("ENOENT");
  expect({ code, stderr }).toEqual({
    code: 1,
    stderr: expect.stringContaining("can't be bound to other Workers"),
  });
});

it("asks for the project, not for a Cloudflare token, when CI has a deploy key and no pakshi.json", async ({
  onTestFinished,
}) => {
  const { pakshi, write } = await openFolder(onTestFinished, {
    PAKSHI_CLOUD: "https://console.example",
    PAKSHI_DEPLOY_KEY: "ci",
  });
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  const { code, stderr } = await pakshi("deploy");
  expect(code).toBe(1);
  expect(stderr).toContain("pakshi.json");
  expect(stderr).not.toContain("CLOUDFLARE_API_TOKEN");
});

it.each([
  { command: "restore", args: ["../backup"] },
  { command: "secret set", args: ["STRIPE_SECRET_KEY"] },
])(
  "leaves $command to the owner's own tool before that tool has uploaded anything",
  async ({ command, args }) => {
    const folder = await openFolder(onTestFinished);
    await writeBuildScript(folder, buildThatLeavesOutput);
    await folder.write(
      "pakshi.json",
      JSON.stringify({ account: "0".repeat(32), name: "shop", ownTool: true }),
    );
    const result = await folder.pakshi(...command.split(" "), ...args, "--json");
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "OwnTool" } });
    await expect(folder.read("output")).rejects.toThrow("ENOENT");
  },
);

it("names a missing backup before it builds the site", async ({ onTestFinished }) => {
  const folder = await openFolder(onTestFinished);
  await writeBuildScript(folder, buildThatLeavesOutput);
  await folder.write("pakshi.json", JSON.stringify({ account: "0".repeat(32), name: "shop" }));
  const result = await folder.pakshi("restore", "backup-of-monday", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({
    error: { message: expect.stringContaining("backup-of-monday") },
  });
  await expect(folder.read("output")).rejects.toThrow("ENOENT");
});

it("refuses a limit that would report no failures", async ({ onTestFinished }) => {
  const { pakshi, write } = await openFolder(onTestFinished);
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ account: "0".repeat(32), name: "shop" }));
  const none = await pakshi("failures", "--limit", "0");
  expect(none.code).toBe(1);
  expect(none.stdout + none.stderr).toContain("--limit");
  expect((await pakshi("failures", "--limit", "1")).stderr).toContain("CLOUDFLARE_API_TOKEN");
});

it("asks where to sign in before it shares the name of this computer", async ({
  onTestFinished,
}) => {
  const { pakshi, read } = await openFolder(onTestFinished);
  const { code, stdout, stderr } = await pakshi("login");
  expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
  expect(stderr).toContain("PAKSHI_CLOUD");
  await expect(read(".config/pakshi/login-request.json")).rejects.toThrow("ENOENT");
});

it("requires an account token for unattended hosting", async ({ onTestFinished }) => {
  const { pakshi } = await openFolder(onTestFinished);
  const { code, stderr } = await pakshi("host", "--name", "club");
  expect(code).toBe(1);
  expect(stderr).toContain("CLOUDFLARE_API_TOKEN");
});

it("rejects a shortened Runtime hash before asking for account access", async ({
  onTestFinished,
}) => {
  const { pakshi } = await openFolder(onTestFinished);
  const result = await pakshi("host", "--approved-runtime-additions", "2733a76bdaed", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({
    error: { code: "HostError", message: expect.stringContaining("SHA-256") },
  });
});

it("refuses Studio setup through a hosted login", async ({ onTestFinished }) => {
  const folder = await openFolder(onTestFinished);
  await writeBuildScript(folder, "");
  await folder.write(
    "pakshi.json",
    JSON.stringify({ origin: "https://console.example", cloud: "school" }),
  );
  const result = await folder.pakshi("owner", "olga@school.example", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "NotOnCloud" } });
});
