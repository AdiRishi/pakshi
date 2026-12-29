import { siteFormat } from "@repo/definition";
import { workerCompatibility } from "@repo/definition/hosting";
import type { CallAnswer, Json } from "@repo/definition/wire";
import { runtimeWorker } from "@repo/local";
import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { Miniflare } from "miniflare";
import type { TestContext } from "vitest";

/** A module as the build of a site writes it. It says which version of the Runtime has answered. */
const followIn = (version: string, payloadVersion: string) => `
const about = { says: "Follow.", who: { visitor: true, public: true, business: true }, reads: false,
  inPreview: false, waits: false, logging: { log: "never" } };
export default { protocol: 1, modules: [{
  id: "acme-follow",
  migrations: [["CREATE TABLE acme_follow_done (runtime TEXT NOT NULL, release INTEGER NOT NULL) STRICT"]],
  operations: [{ name: "acme-follow.ask", ...about }],
  jobs: [{ name: "acme-follow.tell", payloadVersion: "${payloadVersion}" }], hooks: [], backup: null,
  has: { pages: false, waits: false, attention: false }, explainJob: null, schedules: () => [],
  start: ({ storage: { sql } }) => ({
    answer(name, input, call) {
      if (input === "deliveries")
        return { ok: sql.exec("SELECT runtime, release FROM acme_follow_done").toArray() };
      if (input === "queue") {
        const [text, values] = call.saveJob("acme-follow.tell", {}, {});
        sql.exec(text, ...values).toArray();
      }
      return { ok: "${version}" };
    },
    runJob(name, payload, call) {
      sql.exec("INSERT INTO acme_follow_done VALUES (?, ?)", "${version}", call.release.number);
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
export async function openRuntimes(
  { onTestFinished }: TestContext,
  versions: { readonly [version: string]: boolean | { readonly payloadVersion: string } },
  { manualJobs = false } = {},
) {
  const worker = await runtimeWorker();
  const added = (name: string) => {
    const module = versions[name];
    if (!module) return noModules;
    return followIn(name, module === true ? "v1" : module.payloadVersion);
  };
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
                  [`runtime-${name}/added-modules.js`, esm(added(name))],
                ]),
              ),
            },
          },
          exports: { SiteObject: { type: "durable-object", storage: "sqlite" } },
          env: {
            ...(manualJobs && { SIMULATED: text("true") }),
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
  const address = (await miniflare.ready).origin;
  const files = await miniflare.getR2Bucket("FILES", "runtime");
  const runtime = connectToRuntime({
    address,
    send: (request) => fetch(request),
    leave: (file) => files.put(file, ""),
  });

  async function order(path: string, body: Json, version?: string) {
    const answer = await miniflare.dispatchFetch(`https://studio.example/deploy/${path}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${await runtime.deployerKey()}`,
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
    /** Nobody names a version, because the object knows which one the release has. */
    activate: (release: number) => order("activate", { release }),
    /** What a rewind does. */
    switchTo: (version: string) => order("runtime", { to: version }, version),
    /** Whether the release says that it works, as a deployment and a rollback ask it. */
    works: async (release: number) =>
      (
        await miniflare.dispatchFetch("https://site.example/pakshi/release", {
          headers: asSite(release),
        })
      ).ok,
    staff: createStaffClient({ send: runtime.askAsStaff }),
    settle: runtime.settle,
    ask: async (
      release: number,
      input: "version" | "queue" | "deliveries" = "version",
    ): Promise<Json> => {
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
