import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { decodeBuild, encodeBuild, sealBuild } from "@repo/release-format";
import {
  captureBuild,
  describeLeftOut,
  loadBuild,
  loadPreview,
  restoreSource,
} from "@repo/site-build";
import { beforeEach, expect, it } from "vitest";

const output = ".cloudflare/output/v1/workers/default";
const settings = {
  name: "pakshi-site",
  compatibilityDate: "2026-12-01",
  compatibilityFlags: ["nodejs_compat"],
  env: { PAKSHI: { type: "worker", worker: "pakshi-runtime", exportName: "SiteApi" } },
  manifest: { type: "partial", mainModule: "index.js", modules: {} },
};
const config = `
export default { callbacks: [], workflows: [], settings: {}, modules: { forms: {
  id: "forms",
  runtime: "@pakshi/forms-runtime",
  options: { definitions: { enquiry: {
    controls: ["text"],
    required: {email: "text"},
    initialQuestions: [{id: "email", control: "text", label: "Email"}],
  } } },
} } };
`;

beforeEach(async () => {
  const cwd = process.cwd();
  const directory = await mkdtemp(join(cwd, ".site-"));
  process.chdir(directory);
  await mkdir("src");
  await mkdir(join(output, "assets"), { recursive: true });
  await mkdir(join(output, "bundle"));
  await writeFile(join(output, "worker.config.json"), JSON.stringify(settings));
  await writeFile(
    join(output, "bundle/index.js"),
    "export default { fetch() { return new Response('Walks'); } };",
  );
  await writeFile(join(output, "assets/walk.svg"), "<svg>Harbour</svg>");
  await writeFile("AGENTS.md", "Keep the form ID.");
  await writeFile("pnpm-lock.yaml", "lockfileVersion: '9.0'");
  await writeFile("package.json", '{"type":"module"}');
  await writeFile("src/worker.ts", "export const greeting = 'Hello';");
  await writeFile("pakshi.config.ts", config);
  return async () => {
    process.chdir(cwd);
    await rm(directory, { recursive: true, force: true });
  };
});

it("keeps the selected build and its source after newer edits and builds", async () => {
  await writeFile("src/uncommitted.ts", "export const distance = 5;");
  await writeFile("src/.env", "SECRET=not-for-release");
  await writeFile("src/token.key", "not-for-release");
  await writeFile(join(output, "assets/index.js.map"), "not-for-release");
  const first = await captureBuild();
  expect(Buffer.from(encodeBuild(first)).includes("not-for-release")).toBe(false);

  await writeFile("src/uncommitted.ts", "export const distance = 6;");
  await writeFile(join(output, "assets/walk.svg"), "<svg>Forest</svg>");
  const latest = await captureBuild();
  await writeFile("pakshi.config.ts", "throw new Error('unreviewed configuration');");
  expect((await loadBuild()).id).toBe(latest.id);
  const selected = await loadBuild(first.id);
  expect(selected.assets).toEqual([{ path: "walk.svg", bytes: Buffer.from("<svg>Harbour</svg>") }]);
  await restoreSource(selected, "checkout");
  expect(await readFile("checkout/src/uncommitted.ts", "utf8")).toBe("export const distance = 5;");
  expect(await readFile("checkout/AGENTS.md", "utf8")).toBe("Keep the form ID.");
  expect(await readFile("checkout/pnpm-lock.yaml", "utf8")).toBe("lockfileVersion: '9.0'");
});

it("refuses to save a build with a missing project input", async () => {
  await mkdir("shared");
  await writeFile("shared/pricing.ts", "export const amount = 100;");
  await expect(captureBuild(["shared/pricing.ts"])).rejects.toThrow("shared/pricing.ts");
});

it("rejects a build that binds anything but its own Runtime", async () => {
  const original = encodeBuild(await captureBuild());
  const added = Buffer.concat([
    Buffer.from('{"bindings":[{"type":"service","name":"PAKSHI","service":"other-project"}],'),
    original.subarray(1),
  ]);
  expect(() => decodeBuild(added)).toThrow(Error);
  const env = { PAKSHI: { ...settings.env.PAKSHI, worker: "other-project" } };
  await writeFile(join(output, "worker.config.json"), JSON.stringify({ ...settings, env }));
  await expect(captureBuild()).rejects.toThrow(Error);
});

const declaring = config.replace("settings: {}", 'settings: { SMS_KEY: "text" }');
const bindKey = () =>
  writeFile(
    join(output, "worker.config.json"),
    JSON.stringify({
      ...settings,
      env: { ...settings.env, PAKSHI_SITE_SMS_KEY: { type: "secret" } },
    }),
  );

it("prints the line to add when cloudflare.config.ts misses a declared setting", async () => {
  await writeFile("pakshi.config.ts", declaring);
  await expect(captureBuild()).rejects.toThrow("\n  PAKSHI_SITE_SMS_KEY: bindings.secret(),");
});

it("saves the names and types of settings and none of their values", async () => {
  await writeFile("pakshi.config.ts", declaring);
  await writeFile(".dev.vars", "PAKSHI_SITE_SMS_KEY=local-private-key");
  await bindKey();
  const build = await captureBuild([], { PAKSHI_SITE_SMS_KEY: "live-private-key" });
  expect((await loadBuild()).settings).toEqual({ SMS_KEY: "text" });
  expect(Buffer.from(encodeBuild(build)).includes("private-key")).toBe(false);
});

it.each([
  ["src/sms.ts", "local-private-key"],
  [join(output, "bundle/index.js"), "live-private-key"],
])("refuses a build whose %s contains the value of a setting", async (file, value) => {
  await writeFile("pakshi.config.ts", declaring);
  await writeFile(".dev.vars", "PAKSHI_SITE_SMS_KEY=local-private-key");
  await bindKey();
  await writeFile(file, `const key = "${value}";`);
  const error = await captureBuild([], { PAKSHI_SITE_SMS_KEY: "live-private-key" }).catch(String);
  expect(error).toContain("contains the value of PAKSHI_SITE_SMS_KEY");
  expect(error).not.toContain(value);
});

it("does not follow source symlinks into private files", async () => {
  await writeFile(".env", "SECRET=private");
  await symlink("../.env", "src/credentials.ts");
  await expect(captureBuild()).rejects.toThrow(Error);
});

it("refuses a build whose files changed after it was saved", async () => {
  const build = await captureBuild();
  const bytes = Buffer.from(encodeBuild(build));
  bytes[bytes.indexOf("Harbour")] = 0;
  expect(() => decodeBuild(bytes)).toThrow(Error);
  expect((await loadPreview()).id).toBe(build.id);
  await writeFile(join(output, "bundle/index.js"), "export default {};");
  await expect(loadPreview()).rejects.toThrow(Error);
});

it("rejects traversal in a source snapshot", async () => {
  const build = await captureBuild();
  const source = [...build.source, { path: "src/../../outside", bytes: Buffer.from("unsafe") }];
  expect(() => sealBuild({ ...build, source })).toThrow(Error);
});

it("names the files that a saved build leaves out", async () => {
  expect(describeLeftOut()).toBeNull();
  await mkdir("samples");
  for (const file of [".dev.vars", "samples/tom.png", "src/secrets.ts"]) await writeFile(file, "");
  const lines = describeLeftOut()?.split("\n") ?? [];
  expect(lines.filter((line) => line.startsWith("  "))).toEqual(["  samples/", "  src/secrets.ts"]);
});

it("refuses a site that has a job and no way to run it", async () => {
  await writeFile(
    "pakshi.config.ts",
    `
  import { defineSite, on } from "pakshi";
  const members = { id: "auth", runtime: "@pakshi/auth-runtime", options: {}, client: () => ({}) };
  export default defineSite({ modules: { members } }, [on("checkout.paid", async () => {})]);`,
  );
  await expect(captureBuild()).rejects.toThrow("Add the pakshi method");
  await expect(loadBuild()).rejects.toThrow(Error);
});

it("seals what the site handles without the code that handles it", async () => {
  await writeFile(
    join(output, "bundle/index.js"),
    `import { WorkerEntrypoint } from "cloudflare:workers";
  export default class extends WorkerEntrypoint { async pakshi() { return null; } }`,
  );
  await writeFile(
    "pakshi.config.ts",
    `
  import { defineSite, on, schedule } from "pakshi";
  const members = { id: "auth", runtime: "@pakshi/auth-runtime", options: {}, client: () => ({}) };
  export default defineSite({ modules: { members } }, [
      on("checkout.paid", async () => { throw new Error("private"); }),
      schedule({ name: "report", cron: "0 9 * * MON", timeZone: "Europe/London", async run() {} }),
  ]);`,
  );
  const selected = await captureBuild();
  expect(selected.config).toEqual({
    modules: [{ id: "auth", runtime: "@pakshi/auth-runtime", options: {} }],
    site: {
      handlers: ["event:checkout.paid"],
      schedules: [{ name: "report", timeZone: "Europe/London", cron: "0 9 * * MON" }],
    },
  });
  expect((await loadBuild(selected.id)).config).toEqual(selected.config);
});

it("seals the site's records as settings of the Data module", async () => {
  await writeFile(
    "pakshi.config.ts",
    `
    import { collection, defineSite, text } from "pakshi";
    export default defineSite({
      collections: { bookings: collection({ fields: { name: text({ required: true }) } }) },
    });`,
  );
  expect((await captureBuild()).config).toEqual({
    modules: [
      {
        id: "data",
        runtime: "@pakshi/data-runtime",
        options: {
          collections: { bookings: { fields: { name: { type: "text", required: true } } } },
          published: [],
        },
      },
    ],
  });
});

it("seals a separate workflow Worker and previews the saved revision after a source edit", async () => {
  await mkdir("src/workflows");
  await writeFile(
    "src/workflows/booking.ts",
    `
    import { defineSite } from "pakshi";
    import { defineWorkflow } from "pakshi/workflow";
    import { hours } from "../terms";
    export default defineWorkflow({
      site: defineSite({}),
      input: { parse: (value) => value },
      async run({ step }) {
        return step.do("Original offer", async () => hours);
      },
    });
  `,
  );
  await writeFile("src/terms.ts", "export const hours = 48;");
  const build = await captureBuild();
  const saved = decodeBuild(encodeBuild(build));
  const [revision] = saved.workflows ?? [];
  expect(revision).toMatchObject({ name: "booking", sdk: "modules-v2" });
  expect(saved.modules.map((entry) => entry.path)).toEqual(["index.js"]);
  await writeFile("src/terms.ts", "export const hours = 24;");
  expect((await loadPreview()).workflows).toEqual(saved.workflows);
  const next = await captureBuild();
  expect(next.workflows?.[0]?.revision).not.toBe(revision?.revision);
});
