import { expect, it } from "vitest";

import { openFolder } from "../run-command.ts";

it("reports the installed versions and guides even before the owner chooses hosting", async ({
  onTestFinished,
}) => {
  const { write, read, pakshi } = await openFolder(onTestFinished);
  await write(
    "package.json",
    JSON.stringify({
      dependencies: { pakshi: "^1.0.0", "@tanstack/react-start": "1.0.0" },
      devDependencies: { "@pakshi/cli": "1.0.0" },
    }),
  );
  for (const [name, version] of [
    ["pakshi", "1.2.0"],
    ["@pakshi/cli", "1.1.0"],
  ])
    await write(`node_modules/${name}/package.json`, JSON.stringify({ name, version }));
  await write("node_modules/pakshi/llms.txt", "Installed guides");
  await write("node_modules/pakshi/docs/limits.md", "# Limits");

  const result = await pakshi("info", "--json");
  expect(result).toMatchObject({ code: 0, stderr: "" });
  expect(JSON.parse(result.stdout)).toMatchObject({
    versions: { sdk: "1.2.0", cli: "1.1.0" },
    framework: null,
    modules: null,
    hosting: null,
    release: null,
    guides: ["node_modules/pakshi/llms.txt", "node_modules/pakshi/docs/limits.md"],
    issues: expect.arrayContaining([
      expect.stringContaining("pakshi.json"),
      expect.stringContaining("src/site.ts"),
      expect.stringContaining("versions differ"),
      expect.stringContaining("@pakshi/cli doesn't match package.json"),
    ]),
  });
  await expect(read("pakshi.json")).rejects.toThrow("ENOENT");
});

it("keeps release and rollback with the app even when Vite builds its browser assets", async ({
  onTestFinished,
}) => {
  const { write, pakshi } = await openFolder(onTestFinished);
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write(
    "pakshi.json",
    JSON.stringify({ name: "radio", account: "a".repeat(32), ownTool: true }),
  );
  await write("wrangler.json", JSON.stringify({ name: "radio", main: "worker.js" }));
  await write("vite.config.ts", "export default { plugins: [] };");
  const result = await pakshi("info", "--json");
  expect(JSON.parse(result.stdout)).toMatchObject({
    versions: { sdk: null, cli: null },
    hosting: "standalone",
    release: "app",
    framework: "Wrangler",
  });
  const human = await pakshi("info");
  expect(human.stdout).toContain("app's own release");
  expect(human.stdout).toContain("Wrangler");
});

it("keeps a bad setting and failing project code private and cannot write project files", async ({
  onTestFinished,
}) => {
  const { write, read, pakshi } = await openFolder(onTestFinished);
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ account: "secret-value", name: "club" }));
  await write(
    "vite.config.ts",
    `
    import { writeFileSync } from "node:fs";
    console.error("secret-value");
    writeFileSync("changed", "yes");
    throw new Error("secret-value");
  `,
  );
  const result = await pakshi("info", "--json");
  expect(result).toMatchObject({ code: 0, stderr: "" });
  expect(result.stdout).not.toContain("secret-value");
  expect(JSON.parse(result.stdout)).toMatchObject({
    hosting: null,
    release: null,
    framework: null,
    issues: expect.arrayContaining([expect.stringContaining("pakshi.json")]),
  });
  await expect(read("changed")).rejects.toThrow("ENOENT");
});

it("recognizes an app that still needs an account after pakshi add", async ({ onTestFinished }) => {
  const { write, pakshi } = await openFolder(onTestFinished);
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ name: "radio", ownTool: true }));
  const result = await pakshi("info", "--json");
  expect(JSON.parse(result.stdout)).toMatchObject({
    hosting: "standalone",
    release: "app",
    issues: expect.arrayContaining([expect.stringContaining("account")]),
  });
});

it("distinguishes a standalone site released with Pakshi from an app with its own tool", async ({
  onTestFinished,
}) => {
  const { write, pakshi } = await openFolder(onTestFinished);
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ name: "radio", account: "b".repeat(32) }));
  const result = await pakshi("info", "--json");
  expect(result.stdout).not.toContain("b".repeat(32));
  expect(JSON.parse(result.stdout)).toMatchObject({ hosting: "standalone", release: "owner" });
});

it("identifies the missing part of a hosted destination offline", async ({ onTestFinished }) => {
  const { write, pakshi } = await openFolder(onTestFinished, {
    PAKSHI_CLOUD: "https://wrong.example",
  });
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ origin: "https://console.example" }));
  expect(JSON.parse((await pakshi("info", "--json")).stdout)).toMatchObject({
    hosting: "cloud",
    destination: { origin: "https://console.example", cloud: null },
    issues: expect.arrayContaining([expect.stringContaining("pakshi link")]),
  });
  await write("pakshi.json", JSON.stringify({ cloud: "walks" }));
  expect(JSON.parse((await pakshi("info", "--json")).stdout)).toMatchObject({
    destination: { origin: null, cloud: "walks" },
    issues: expect.arrayContaining([expect.stringContaining("origin")]),
  });
  expect((await pakshi("login")).stderr).toContain("Confirm the console");
  expect((await pakshi("deploy")).stderr).toContain("Confirm the console");
});
