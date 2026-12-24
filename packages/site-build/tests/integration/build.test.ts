import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { decodeBuild, encodeBuild, sealBuild, withContentTypes } from "@repo/release-format";
import {
  captureBuild,
  describeLeftOut,
  loadBuild,
  loadPreview,
  restoreSource,
} from "@repo/site-build";
import { Miniflare } from "miniflare";
import { beforeEach, expect, it, onTestFinished } from "vitest";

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
  await mkdir(join(output, "assets/assets"));
  await writeFile(join(output, "assets/assets/index.js.map"), "not-for-release");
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

/** What Vite leaves behind for a file in `public`. */
async function publicFile(path: string, contents: string | Uint8Array = path) {
  for (const root of ["public", join(output, "assets")]) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
}

it("publishes and hands over any file in public", async () => {
  const files = [".well-known/security.txt", "data.json", "menu.pdf", "uploads/Map (new).gpx"];
  for (const path of [...files, ".DS_Store"]) await publicFile(path);
  const build = decodeBuild(encodeBuild(await captureBuild()));
  expect(build.assets.map(({ path }) => path)).toEqual([...files, "walk.svg"]);
  await restoreSource(build, "checkout");
  expect(await readFile("checkout/public/.well-known/security.txt", "utf8")).toBe(files[0]);
});

it("names each public file that cannot go online, and saves nothing", async () => {
  await publicFile(".env", "KEY=private");
  await publicFile("scan.pdf", new Uint8Array(25 * 1024 * 1024 + 1));
  await publicFile("_headers", "/page\n  X-Robots-Tag: noindex\n".repeat(99));
  const named = ["production.env", "keys/server.pem", "dump.sql", "Menü.pdf", "film.mp4"];
  for (const path of named) await publicFile(path);
  const error = await captureBuild().catch(String);
  for (const path of [".env", "scan.pdf", "_headers", ...named])
    expect(error).toContain(`\n  public/${path} `);
  await expect(loadBuild()).rejects.toThrow("No saved build");
});

it("serves files with their registered type, except where the site sets one itself", async () => {
  const file = (path: string, text = path) => ({ path, bytes: Buffer.from(text) });
  const own = `/*.ics
  Content-Type: text/plain
/route.gpx
  Content-Type: text/xml`;
  const files = withContentTypes([
    ...["walks.ics", "route.gpx", "other.gpx", "talk.m4a"].map((path) => file(path)),
    file("_headers", own),
  ]);
  for (const { path, bytes } of files) await writeFile(path, bytes);
  const server = new Miniflare({
    workers: [
      {
        config: {
          name: "site",
          compatibilityDate: "2026-12-01",
          assets: { directory: process.cwd() },
          env: { ASSETS: { type: "assets" } },
          manifest: {
            mainModule: "site.js",
            modulesRoot: process.cwd(),
            modules: {
              "site.js": {
                type: "esm",
                contents: "export default { fetch: (request, env) => env.ASSETS.fetch(request) }",
              },
            },
          },
        },
      },
    ],
  });
  onTestFinished(() => server.dispose());
  const type = async (path: string) =>
    (await server.dispatchFetch("http://site/" + path)).headers.get("Content-Type");
  expect(await type("walks.ics")).toBe("text/plain");
  expect(await type("route.gpx")).toBe("text/xml");
  expect(await type("other.gpx")).toBe("application/gpx+xml");
  // This server knows the type by itself, and Cloudflare only knows it from the rule.
  expect(await readFile("_headers", "utf8")).toContain("/*.m4a\n  Content-Type: audio/mp4\n");
});

it("publishes a film once the site's own code answers for it", async () => {
  await publicFile("films/harbour.mp4");
  const assets = { runWorkerFirst: ["/*.mp4"] };
  const env = { ...settings.env, ASSETS: { type: "assets" } };
  await writeFile(join(output, "worker.config.json"), JSON.stringify({ ...settings, assets, env }));
  const { id } = await captureBuild();
  expect(await loadBuild()).toMatchObject({ id, workerFirst: ["/*.mp4"] });
  expect((await loadPreview()).id).toBe(id);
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

// Once Pakshi is published, never make this file again. Every live site has a build like it.
const firstBuild = new URL("../fixtures/first-build.pakshi", import.meta.url);

it("reads, saves and hands over a build that the first version of Pakshi made", async () => {
  const id = "17334b4fb7a891b0f17057f1fa2547b08525b9cd7229ad15face1d612714bb7b";
  const build = decodeBuild(await readFile(firstBuild));
  expect(build).toMatchObject({ id, compatibilityDate: "2026-12-01", workerFirst: ["/*.mp4"] });
  // A rollback saves it again.
  expect(decodeBuild(encodeBuild(build)).id).toBe(id);
  await restoreSource(build, "checkout");
  expect(await readFile("checkout/AGENTS.md", "utf8")).toBe("Keep the form ID.\n");
});

it("still reads a build with a file that new builds refuse as private", async () => {
  const build = await captureBuild();
  const file = (path: string) => ({ path, bytes: Buffer.from("KEY=old") });
  const old = sealBuild({
    ...build,
    assets: [file("production.env")],
    source: [...build.source, file("public/production.env")],
  });
  expect(decodeBuild(encodeBuild(old)).id).toBe(old.id);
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
