import { randomBytes } from "node:crypto";

import { siteFormat } from "@repo/definition";
import { deployerFileOf, workerCompatibility } from "@repo/definition/hosting";
import type { CallAnswer, Json } from "@repo/definition/wire";
import { runtimeWorker } from "@repo/local";
import { Miniflare } from "miniflare";
import { onTestFinished } from "vitest";

/** A module as the build of a site writes it. It says which version of the Runtime has answered. */
const followIn = (version: string) => `
const about = { says: "Follow.", who: { visitor: true, public: true, business: true }, reads: false,
  inPreview: false, waits: false, logging: { log: "never" } };
export default { protocol: 1, modules: [{
  id: "acme-follow",
  migrations: [["CREATE TABLE acme_follow_done (by TEXT NOT NULL) STRICT"]],
  operations: [{ name: "acme-follow.ask", ...about }],
  jobs: ["acme-follow.tell"], hooks: [], backup: null,
  has: { pages: false, waits: false, attention: false }, explainJob: null, schedules: () => [],
  start: ({ storage: { sql } }) => ({
    answer(name, { leavesJob }, call) {
      if (leavesJob) {
        const [text, values] = call.saveJob("acme-follow.tell", {}, {});
        sql.exec(text, ...values).toArray();
      }
      return { ok: "${version}" };
    },
    runJob() {
      sql.exec("INSERT INTO acme_follow_done VALUES (?)", "${version}");
      return { ok: null };
    },
    join: () => ({ ok: null }), waits: () => [], attention: () => [],
    show: async () => new Response("Not found", { status: 404 }),
  }),
}] };`;
const noModules = "export default { protocol: 1, modules: [] };";

const definition = (hasModule: boolean) => ({
  format: siteFormat,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  ...(hasModule && {
    modules: { follow: { id: "acme-follow", package: "acme-follow", options: {} } },
  }),
});
const visitor = { session: null, guest: null, preview: null, address: null };

/**
 * The built Runtime as a deployment leaves it on Cloudflare, with several versions in one script. Each
 * is named here with whether the site's module is in it. The first is live, and the last the newest.
 */
export async function openRuntimes(versions: { readonly [version: string]: boolean }) {
  const worker = await runtimeWorker();
  const names = Object.keys(versions);
  const esm = (contents: string) => ({ type: "esm" as const, contents });
  const text = (value: string) => ({ type: "text" as const, value });
  const loads = names.map((name) => `"${name}": () => import("./runtime-${name}/worker.js")`);
  const entry = `import { shell } from "./runtime-${names.at(-1)}/worker.js";
    const { Entrance, SiteObject } = shell({ ${loads.join(", ")} });
    export { Entrance, SiteObject };
    export default { fetch(request, env, ctx) {
      const props = JSON.parse(request.headers.get("Test-Door") ?? "{}");
      return ctx.exports.Entrance({ props }).fetch(request);
    } };`;
  const miniflare = new Miniflare({
    cf: false,
    handleStructuredLogs: () => undefined,
    unsafeCdnCgiAllowedHosts: ["site.example", "studio.example"],
    workers: [
      {
        config: {
          name: "runtime",
          ...workerCompatibility,
          manifest: {
            mainModule: "entry.js",
            modules: {
              "entry.js": esm(entry),
              ...Object.fromEntries(
                names.flatMap((name) => [
                  [`runtime-${name}/worker.js`, esm(worker)],
                  [
                    `runtime-${name}/added-modules.js`,
                    esm(versions[name] ? followIn(name) : noModules),
                  ],
                ]),
              ),
            },
          },
          exports: { SiteObject: { type: "durable-object", storage: "sqlite" } },
          env: {
            OBJECT: { type: "durable-object", worker: "runtime", exportName: "SiteObject" },
            FILES: { type: "r2", name: "files" },
            IMAGES: { type: "images" },
            SITE: { type: "worker", worker: "site" },
            SITE_ADDRESS: text("https://site.example"),
            STUDIO_ADDRESS: text("https://studio.example"),
          },
        },
      },
      {
        config: {
          name: "site",
          ...workerCompatibility,
          manifest: {
            mainModule: "site.js",
            modules: {
              "site.js": esm("export default { fetch: () => Response.json({ ok: null }) }"),
            },
          },
        },
      },
    ],
  });
  onTestFinished(() => miniflare.dispose());
  await miniflare.ready;
  const key = `everything.${Math.floor(Date.now() / 1000) + 900}.${randomBytes(24).toString("base64url")}`;
  const files = await miniflare.getR2Bucket("FILES", "runtime");
  await files.put((await deployerFileOf(key, ["everything"], Date.now())) ?? "", "");

  async function order(path: string, body: Json, version?: string) {
    const answer = await miniflare.dispatchFetch(`https://studio.example/deploy/${path}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(version !== undefined && { "Pakshi-Version": version }),
      },
    });
    const said = await answer.text();
    if (!answer.ok) throw new Error(`${path}: ${answer.status} ${said}`);
    return said ? JSON.parse(said) : null;
  }
  const asSite = (release: number) => ({
    "Test-Door": JSON.stringify({ door: "site", release }),
    "Content-Type": "application/json",
  });
  return {
    /** Prepares a release with a version of the Runtime, and gives its number. */
    prepare: async (version: string, hasModule: boolean): Promise<number> =>
      (await order("prepare", definition(hasModule), version)).release,
    activate: (version: string, release: number) => order("activate", { release }, version),
    /** What a rewind does. */
    switchTo: (version: string) => order("runtime", { to: version }, version),
    /** Whether the release says that it works, as a deployment and a rollback ask it. */
    works: async (release: number) =>
      (
        await miniflare.dispatchFetch("https://site.example/pakshi/release", {
          headers: asSite(release),
        })
      ).ok,
    /** What the Runtime says to a rollback. */
    versionOf: async (release: number): Promise<string | undefined> => {
      const answer = await miniflare.dispatchFetch("https://studio.example/deploy/status", {
        headers: { Authorization: `Bearer ${key}` },
      });
      const { releases }: { releases: { release: number; version: string }[] } = JSON.parse(
        await answer.text(),
      );
      return releases.find((one) => one.release === release)?.version;
    },
    /** The jobs that wait. */
    jobs: async (): Promise<{ attempts: Json; dueAt: Json }[]> => {
      const batch = [{ sql: "SELECT attempts, due_at FROM pakshi_jobs" }];
      const [waiting]: [[Json, Json][]] = await order("database", { batch });
      return waiting.map(([attempts, dueAt]) => ({ attempts, dueAt }));
    },
    /** The versions that have run the module's job. */
    jobsDone: async (): Promise<Json[]> =>
      (await order("database", { batch: [{ sql: "SELECT by FROM acme_follow_done" }] }))[0].flat(),
    /** Which version answers the module's call for a visitor who has this release, or why none does. */
    ask: async (release: number, input = {}): Promise<Json> => {
      const answer = await miniflare.dispatchFetch("https://site.example/call", {
        method: "POST",
        headers: asSite(release),
        body: JSON.stringify({
          call: "acme-follow.ask",
          input,
          visitor,
          extension: null,
          run: null,
          pressedBy: null,
          actor: "visitor",
        }),
      });
      // SAFETY: Only the Runtime answers here, always in this form.
      const said = (await answer.json()) as CallAnswer;
      return "ok" in said ? said.ok : JSON.stringify(said);
    },
  };
}
