import type { TestContext } from "node:test";

import { createControl } from "@repo/cloud-client";
import { cloudHost } from "@repo/cloud-host";
import { bundle as runtime, cloudflareAccount, target } from "@repo/cloudflare-account";
import { deployRelease, type Change } from "@repo/deploy";
import { siteHostname, siteId } from "@repo/domains";
import {
  Miniflare,
  type MiniflareOptions,
  Request as LocalRequest,
  Response as LocalResponse,
} from "miniflare";

import { bundle } from "../../src/host.ts";

/** The operator keeps each credential in a file of this name. */
export const credential = (name: string) => Buffer.from(name.padEnd(32, ".")).toString("hex");
export const installation = "club-" + credential("installation").slice(0, 8);
const hash = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", Buffer.from(text))).toHex();

/** A dispatch namespace. It hands each request to the Worker that the deployment uploaded. */
const namespace = `import { RpcTarget, WorkerEntrypoint } from "cloudflare:workers";
class Uploaded extends RpcTarget {
  constructor(name) { super(); this.name = name; }
  fetch(request) {
    const sent = new Request(request);
    sent.headers.set("X-Worker", this.name);
    return fetch(sent);
  }
}
export class Namespace extends WorkerEntrypoint {
  get(name) { return new Uploaded(name); }
}
export default {};`;

type Worker = MiniflareOptions["workers"][number];

/**
 * Pakshi Cloud on this machine. The control Worker and the dispatcher are the real ones. Uploaded
 * Workers live in the stand-in for Cloudflare's API, which answers for them.
 */
export async function pakshiCloud(context: TestContext, projects: readonly string[]) {
  const account = cloudflareAccount(context);
  const domain = "team.workers.dev";
  const address = `${installation}-site-*.${domain}`;
  const hostname = (project: string) => siteHostname(address, project);
  const url = `https://${installation}-api.${domain}`;
  const [api, dispatcher] = await Promise.all([
    bundle("apps/cloud-api/src/index.ts"),
    bundle("apps/dispatch/src/index.ts"),
  ]);
  const worker = (name: string, contents: string, env: Worker["config"]["env"] = {}): Worker => ({
    config: {
      name,
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat"],
      manifest: {
        mainModule: "worker.mjs",
        modulesRoot: process.cwd(),
        modules: { "worker.mjs": { type: "esm", contents } },
      },
      env,
    },
    dev: {
      outboundService: {
        type: "fetcher",
        async handler(request) {
          const { method, headers, url } = request;
          const body = method === "GET" ? null : await request.text();
          const name = headers.get("X-Worker") ?? "";
          const sent = new Request(url, { method, headers: [...headers], body });
          const answer = await account.visit(name, sent);
          return new LocalResponse(await answer.text(), {
            status: answer.status,
            headers: [...answer.headers],
          });
        },
      },
    },
  });
  const sites = { type: "worker", worker: "namespace", exportName: "Namespace" } as const;
  const releases = { type: "r2", name: "releases" } as const;
  const drafts = { type: "r2", name: "drafts" } as const;
  const local = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    workers: [
      worker("control", api, {
        INSTALLATION: { type: "text", value: installation },
        SITE_ADDRESS: { type: "text", value: address },
        CONTROL: {
          type: "json",
          value: {
            operators: await Promise.all(
              ["club", "guide", "helper", "stranger"].map(async (id) => ({
                id,
                tokenHash: await hash(credential("operator-" + id)),
              })),
            ),
            projects: await Promise.all(
              projects.map(async (project) => ({
                project,
                environment: "production",
                owner: "club",
                grants: [
                  { operator: "guide", role: "publisher" },
                  { operator: "helper", role: "reader" },
                ],
                accessDigest: await hash(credential("access-" + project)),
              })),
            ),
          },
        },
        ACTIVATION_TOKEN: { type: "text", value: credential("activation") },
        RELEASES: releases,
        DRAFT_PREVIEWS: drafts,
        STAFF_ORIGIN: { type: "text", value: url },
        STAFF_TOKENS: {
          type: "text",
          value: JSON.stringify(
            Object.fromEntries(
              projects.map((project) => [project, credential("runtime-" + project)]),
            ),
          ),
        },
        STAFF_DB: { type: "d1", id: "staff" },
        PRODUCTION_SITES: sites,
        PRODUCTION_RUNTIMES: sites,
      }),
      worker("dispatcher", dispatcher, {
        SITE_ADDRESS: { type: "text", value: address },
        ROUTES: releases,
        DRAFT_PREVIEWS: drafts,
        PRODUCTION: sites,
      }),
      worker("namespace", namespace),
    ],
  });
  context.after(() => local.dispose());

  /** Answers a request to the control Worker before that does, or after it. */
  let intercept: (path: string, send: () => Promise<Response>) => Promise<Response> = (_, send) =>
    send();
  const send = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const request = new Request(input, init);
    const { host, pathname, href } = new URL(request.url);
    const control = host === new URL(url).host;
    if (!control && !projects.some((project) => hostname(project) === host))
      return send(input, init);
    const { method } = request;
    const forward = async () => {
      const found = await local.getWorker(control ? "control" : "dispatcher");
      const answer = await found.fetch(
        new LocalRequest(href, {
          method,
          headers: [...request.headers],
          body: method === "GET" ? null : await request.text(),
        }),
      );
      return new Response(await answer.arrayBuffer(), {
        status: answer.status,
        headers: [...answer.headers],
      });
    };
    return control ? intercept(pathname, forward) : forward();
  }) satisfies typeof fetch);

  const cloud = {
    name: installation,
    auth: { accountId: target.accountId, token: "token" },
    url,
    control: createControl(url, credential("operator-club")),
    activationToken: credential("activation"),
    queue: installation + "-jobs",
    releases: "releases",
  };
  account.buckets.set("releases", new Map());
  account.buckets.set("workflow-code", new Map());
  const uploaded = (project: string) =>
    [...account.scripts.keys()].filter((name) => name.startsWith(project + "-"));
  const visit = (project: string, path: string) =>
    fetch(`https://${hostname(project)}${path}`, {
      headers: { "X-Pakshi-Access": credential("access-" + project) },
    });

  return {
    account,
    control: cloud.control,
    deploy: (project: string, change: Change) =>
      deployRelease({ ...runtime, name: siteId(installation, { project }) }, change, async () =>
        cloudHost(cloud, {
          project,
          environment: "production",
          hostname: hostname(project),
          sites: "sites",
          runtimes: "runtimes",
          gateway: installation + "-gateway-production",
          workflowHost: installation + "-workflows-production",
          workflowCode: "workflow-code",
          staffToken: credential("runtime-" + project),
          accessCode: credential("access-" + project),
          passphrase: credential("record-" + project),
        }),
      ),
    /** The build and the Runtime that visitors get. */
    live: async (project: string) => {
      const [build = "", , runtime = ""] = (
        await (await visit(project, "/api/ready")).text()
      ).split(":");
      return { build, runtime, key: account.liveBinding(runtime, "PAKSHI_VAULT_TOKEN") };
    },
    /** The names of the Workers that the project has now. */
    uploaded,
    /** The project's deployment record as it is in its database. */
    record: (project: string) => {
      const name = siteId(installation, { project }) + "-deploy";
      const found = [...account.databases.values()].find((database) => database.name === name);
      if (!found) throw new Error(`There is no ${name}.`);
      return found.db;
    },
    interrupt(answer: typeof intercept) {
      intercept = answer;
      return () => {
        intercept = (_, send) => send();
      };
    },
  };
}
