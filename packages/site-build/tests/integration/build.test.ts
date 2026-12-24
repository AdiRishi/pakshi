import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { decodeBuild, encodeBuild, sealBuild } from "@repo/release-format";
import {
  captureBuild,
  describeLeftOut,
  loadBuild,
  loadPreview,
  localSettings,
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

it("restores the site's library and local Pakshi distributions without private files", async () => {
  await mkdir("lib");
  await writeFile("lib/shop.ts", "export const price = 100;");
  await writeFile("lib/credentials.ts", "private");
  await mkdir("pakshi-packages");
  await writeFile("pakshi-packages/pakshi-cli-0.0.0.tgz", "packaged CLI");
  await writeFile("pakshi-packages/internal.tgz", "private");
  const build = await captureBuild();
  await restoreSource(build, "checkout");
  expect(await readFile("checkout/lib/shop.ts", "utf8")).toBe("export const price = 100;");
  expect(await readFile("checkout/pakshi-packages/pakshi-cli-0.0.0.tgz", "utf8")).toBe(
    "packaged CLI",
  );
  expect(build.source.map((file) => file.path)).not.toContain("lib/credentials.ts");
  expect(build.source.map((file) => file.path)).not.toContain("pakshi-packages/internal.tgz");
});

it("refuses to save a build with a missing project input", async () => {
  await mkdir("shared");
  await writeFile("shared/pricing.ts", "export const amount = 100;");
  await expect(captureBuild(["shared/pricing.ts"])).rejects.toThrow("shared/pricing.ts");
});

it("reports inherited compiler settings that would be missing after recovery", async () => {
  await writeFile("tsconfig.json", '{"extends":"./tsconfig.base.json"}');
  await writeFile("tsconfig.base.json", '{"extends":"./compiler.json"}');
  await writeFile("compiler.json", '{"compilerOptions":{"strict":true}}');
  await expect(captureBuild()).rejects.toThrow("compiler.json");
});

it("rejects an output that targets another Runtime", async () => {
  const env = { PAKSHI: { ...settings.env.PAKSHI, worker: "other-project" } };
  await writeFile(join(output, "worker.config.json"), JSON.stringify({ ...settings, env }));
  await expect(captureBuild()).rejects.toThrow(Error);
});

const declaring = (settings: string) => config.replace("settings: {}", `settings: ${settings}`);
const bind = (...names: string[]) =>
  writeFile(
    join(output, "worker.config.json"),
    JSON.stringify({
      ...settings,
      env: {
        ...settings.env,
        ...Object.fromEntries(names.map((name) => [name, { type: "secret" }])),
      },
    }),
  );

it("prints the lines to add when cloudflare.config.ts misses a declared setting", async () => {
  await writeFile("pakshi.config.ts", declaring('{ SMS_KEY: "text", SMS_ON: "boolean" }'));
  await bind("PAKSHI_SITE_SMS_ON");
  await expect(captureBuild()).rejects.toThrow("\n  PAKSHI_SITE_SMS_KEY: bindings.secret(),");
  await bind("PAKSHI_SITE_SMS_KEY", "PAKSHI_SITE_SMS_ON", "PAKSHI_SITE_OLD_KEY");
  await expect(captureBuild()).rejects.toThrow("does not declare");
});

it("saves the names and types of settings and none of their values", async () => {
  await writeFile("pakshi.config.ts", declaring('{ SMS_KEY: "text" }'));
  await writeFile(".dev.vars", "PAKSHI_SITE_SMS_KEY=local-private-key");
  await bind("PAKSHI_SITE_SMS_KEY");
  const build = await captureBuild([], { PAKSHI_SITE_SMS_KEY: "live-private-key" });
  expect((await loadBuild()).settings).toEqual({ SMS_KEY: "text" });
  expect((await loadPreview()).settings).toEqual({ SMS_KEY: "text" });
  expect(Buffer.from(encodeBuild(build)).includes("private-key")).toBe(false);
});

it.each([
  ["src/sms.ts", "local-private-key"],
  [join(output, "assets/app.js"), "local-private-key"],
  [join(output, "bundle/index.js"), "live-private-key"],
])("refuses a build whose %s contains the value of a setting", async (file, value) => {
  await writeFile("pakshi.config.ts", declaring('{ SMS_KEY: "text" }'));
  await writeFile(".dev.vars", "PAKSHI_SITE_SMS_KEY=local-private-key");
  await bind("PAKSHI_SITE_SMS_KEY");
  await writeFile(file, `const key = "${value}";`);
  const error = await captureBuild([], { PAKSHI_SITE_SMS_KEY: "live-private-key" }).catch(String);
  expect(error).toContain("contains the value of PAKSHI_SITE_SMS_KEY");
  expect(error).not.toContain(value);
});

it.each([
  ["a private key on several lines", "-----BEGIN KEY-----\nabc123\n-----END KEY-----"],
  ["a key with a quote in it", 'clinic"private"key'],
])("finds %s as it is written in source", async (_kind, value) => {
  await writeFile("pakshi.config.ts", declaring('{ SMS_KEY: "text" }'));
  await bind("PAKSHI_SITE_SMS_KEY");
  await writeFile("src/sms.ts", `const key = ${JSON.stringify(value)};`);
  await expect(captureBuild([], { PAKSHI_SITE_SMS_KEY: value })).rejects.toThrow("src/sms.ts");
});

it("says what to do when the value it found is public", async () => {
  await writeFile("pakshi.config.ts", declaring('{ SMS_FROM: "text" }'));
  await bind("PAKSHI_SITE_SMS_FROM");
  await writeFile("src/contact.ts", 'export const phone = "+441632960123";');
  await expect(captureBuild([], { PAKSHI_SITE_SMS_FROM: "+441632960123" })).rejects.toThrow(
    "remove the setting",
  );
});

it.each([".dev.vars.production", ".dev.vars.development"])(
  "refuses %s, which Cloudflare would read instead of the checked values",
  async (file) => {
    await writeFile("pakshi.config.ts", declaring('{ SMS_KEY: "text" }'));
    await bind("PAKSHI_SITE_SMS_KEY");
    await writeFile(".dev.vars", "PAKSHI_SITE_SMS_KEY=local-private-key");
    await writeFile(file, "PAKSHI_SITE_SMS_KEY=other-private-key");
    await expect(captureBuild()).rejects.toThrow(file);
    expect(() => localSettings({ SMS_KEY: "text" })).toThrow(file);
  },
);

it("names a binding that lacks the prefix, and the name to use", async () => {
  await writeFile("pakshi.config.ts", declaring('{ SMS_KEY: "text" }'));
  await bind("SMS_KEY");
  await expect(captureBuild()).rejects.toThrow("PAKSHI_SITE_SMS_KEY");
});

it("accepts settings whose values are public in the source anyway", async () => {
  await writeFile(
    "pakshi.config.ts",
    declaring('{ SMS_FROM: "text", SMS_HOST: "url", SMS_ON: "boolean" }'),
  );
  await bind("PAKSHI_SITE_SMS_FROM", "PAKSHI_SITE_SMS_HOST", "PAKSHI_SITE_SMS_ON");
  await writeFile(
    ".dev.vars",
    "PAKSHI_SITE_SMS_FROM=Clinic\nPAKSHI_SITE_SMS_HOST=http://localhost:4000/\nPAKSHI_SITE_SMS_ON=true",
  );
  await writeFile("src/sms.ts", 'export const test = ["Clinic", "http://localhost:4000/", true];');
  await expect(captureBuild()).resolves.toMatchObject({ settings: { SMS_FROM: "text" } });
});

it("rejects binding requests added to a portable build", async () => {
  const original = encodeBuild(await captureBuild());
  const bytes = Buffer.concat([
    Buffer.from('{"bindings":[{"type":"service","name":"PAKSHI","service":"other-project"}],'),
    original.subarray(1),
  ]);
  expect(() => decodeBuild(bytes)).toThrow(Error);
});

it("refuses to report a sealed ID when preview files have changed", async () => {
  const build = await captureBuild();
  expect((await loadPreview()).id).toBe(build.id);
  await writeFile(join(output, "bundle/index.js"), "export default {};");
  await expect(loadPreview()).rejects.toThrow(Error);
});

it("does not follow source symlinks into private files", async () => {
  await writeFile(".env", "SECRET=private");
  await symlink("../.env", "src/credentials.ts");
  await expect(captureBuild()).rejects.toThrow(Error);
});

it.each(["Walks", "Harbour", "Hello"])("rejects a modified file containing %s", async (token) => {
  const bytes = Buffer.from(encodeBuild(await captureBuild()));
  const position = bytes.indexOf(token);
  expect(position).toBeGreaterThan(0);
  bytes[position] = 0;
  expect(() => decodeBuild(bytes)).toThrow(Error);
});

it("refuses a damaged build in the local cache", async () => {
  const { id } = await captureBuild();
  const path = join(".pakshi/builds", id);
  await rm(path);
  await writeFile(path, "incomplete");
  await expect(loadBuild(id)).rejects.toThrow(Error);
});

it("names the files that a saved build leaves out, but not generated or hidden ones", async () => {
  expect(describeLeftOut()).toBeNull();
  await mkdir("tests");
  await mkdir("samples/photos", { recursive: true });
  await mkdir("src/node_modules");
  for (const file of [
    ".dev.vars",
    "samples/photos/tom.png",
    "src/.env",
    "src/node_modules/index.js",
    "src/routeTree.gen.ts",
    "src/secrets.ts",
    "tests/booking.test.ts",
  ])
    await writeFile(file, "");
  const [, ...lines] = describeLeftOut()?.split("\n") ?? [];
  expect(lines.filter((line) => line.startsWith("  "))).toEqual(["  samples/", "  src/secrets.ts"]);
  expect(lines.at(-1)).toContain("src/, lib/, public/, migrations/, tests/, scripts/");
});

it("rejects traversal in a source snapshot", async () => {
  const build = await captureBuild();
  const source = [...build.source, { path: "src/../../outside", bytes: Buffer.from("unsafe") }];
  expect(() => sealBuild({ ...build, source })).toThrow(Error);
});

const calendar = {
  id: "content",
  runtime: "@pakshi/content-runtime",
  options: {
    locales: ["en", "fr"],
    defaultLocale: "en",
    collections: {
      walks: { publishing: true, fields: { title: { type: "text", localized: true } } },
    },
  },
};

it("keeps a content-only build independent of its SDK alias and local changes", async () => {
  await writeFile(
    "pakshi.config.ts",
    `export default { callbacks: [], workflows: [], settings: {}, modules: { calendar: { ...${JSON.stringify(calendar)}, client() {} } } };`,
  );
  await captureBuild();
  await writeFile("pakshi.config.ts", config);
  const preview = await loadPreview();
  expect(preview.runtime).toEqual({ modules: [calendar] });
});

it("packages one module on its own under its permanent ID", async () => {
  await writeFile(
    "pakshi.config.ts",
    'export default { callbacks: [], workflows: [], settings: {}, modules: { members: { id: "auth", runtime: "@pakshi/auth-runtime", options: {}, client() {} } } };',
  );
  const build = decodeBuild(encodeBuild(await captureBuild()));
  expect(build.config).toEqual({
    modules: [{ id: "auth", runtime: "@pakshi/auth-runtime", options: {} }],
  });
});

it("packages both modules under their permanent IDs", async () => {
  await writeFile(
    "pakshi.config.ts",
    config.replace("forms: {", `calendar: ${JSON.stringify(calendar)}, requests: {`),
  );
  const build = decodeBuild(encodeBuild(await captureBuild()));
  expect(build.config.modules).toMatchObject([
    calendar,
    { id: "forms", options: { definitions: { enquiry: { required: { email: "text" } } } } },
  ]);
});

it("rejects duplicate module IDs instead of overwriting one SDK alias with another", async () => {
  const content = JSON.stringify(calendar);
  await writeFile(
    "pakshi.config.ts",
    `export default { callbacks: [], workflows: [], settings: {}, modules: { calendar: ${content}, listings: ${content} } };`,
  );
  await expect(captureBuild()).rejects.toThrow("Add the content module only once.");
});

const siteWith = (callbacks: string) => `
  import { defineSite, on, schedule } from "pakshi";
  const members = { id: "auth", runtime: "@pakshi/auth-runtime", options: {}, client: () => ({}) };
  export default defineSite({ modules: { members } }, [${callbacks}]);`;

it("seals what the site handles without the code that handles it", async () => {
  await writeFile(
    "pakshi.config.ts",
    siteWith(`
      on("checkout.paid", async () => { throw new Error("private"); }),
      schedule({ name: "report", cron: "0 9 * * MON", timeZone: "Europe/London", async run() {} }),
    `),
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

it.each([
  [
    "a day that never comes",
    'schedule({ name: "report", cron: "0 9 31 FEB *", timeZone: "UTC", run() {} })',
  ],
  [
    "an unknown time zone",
    'schedule({ name: "report", cron: "0 9 * * MON", timeZone: "Europe/Nowhere", run() {} })',
  ],
  ["two handlers for an event", 'on("checkout.paid", () => {}), on("checkout.paid", () => {})'],
])("rejects %s before publication", async (_problem, callbacks) => {
  await writeFile("pakshi.config.ts", siteWith(callbacks));
  await expect(captureBuild()).rejects.toThrow(Error);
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

it("needs the code of every workflow the site declares", async () => {
  await writeFile(
    "pakshi.config.ts",
    `
    import { collection, defineSite, text, workflow } from "pakshi";
    export default defineSite({
      collections: { bookings: collection({ fields: { name: text() } }) },
      workflows: { reminder: workflow() },
    });`,
  );
  await expect(captureBuild()).rejects.toThrow("Add src/workflows/reminder.ts");
});

it("keeps the format 2 build ID when a site has no workflows", () => {
  const build = sealBuild({
    config: { modules: [{ id: "email", runtime: "@pakshi/email-runtime", options: {} }] },
    mainModule: "entry.js",
    modules: [{ path: "entry.js", bytes: Buffer.from("export default {};") }],
    assets: [],
    source: [
      "AGENTS.md",
      "pnpm-lock.yaml",
      "package.json",
      "pakshi.config.ts",
      "src/worker.ts",
    ].map((path) => ({ path, bytes: new Uint8Array() })),
  });
  expect(decodeBuild(encodeBuild(build)).id).toBe(
    "68f41eb45069377b056ac59682278c39eb2fb099aaa795cede6b16b229fc6805",
  );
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
  const corrupted = encodeBuild(build);
  corrupted[corrupted.length - 1] = 0;
  expect(() => decodeBuild(corrupted)).toThrow("Invalid checksum for booking.");
});

it("rejects a workflow that depends on code outside the recovered source", async () => {
  await mkdir("src/workflows");
  await writeFile("private.ts", "export default () => 48;");
  await writeFile("src/workflows/booking.ts", 'export { default } from "../../private.ts";');
  await expect(captureBuild()).rejects.toThrow("The site needs private.ts");
});
