import type { TestContext } from "node:test";

import { createControl } from "@repo/cloud-client";
import { cloudHost } from "@repo/cloud-host";
import { bundle as runtime, cloudflareAccount, target } from "@repo/cloudflare-account";
import { deployRelease, type Change } from "@repo/deploy";
import { siteHostname, siteId } from "@repo/domains";
import { cloudflare } from "@repo/publish-worker";
import * as Redacted from "effect/Redacted";
import {
  Miniflare,
  type MiniflareOptions,
  Request as LocalRequest,
  Response as LocalResponse,
} from "miniflare";

import { bundle } from "./bundle.ts";

export const installation = "cloud-aaaaaa";
const operatorToken = "operator";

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
  const local = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    workers: [
      worker("control", api, {
        INSTALLATION: { type: "text", value: installation },
        SITE_ADDRESS: { type: "text", value: address },
        OPERATOR_TOKEN: { type: "text", value: operatorToken },
        PROJECT_KEY: { type: "text", value: "project-key" },
        VERSION: { type: "json", value: { id: "one" } },
        RELEASES: releases,
        STAFF_ORIGIN: { type: "text", value: url },
        STAFF_SECRET: { type: "text", value: "a-secret-of-more-than-32-characters" },
        STAFF_DB: { type: "d1", id: "staff" },
        SITES: sites,
        RUNTIMES: sites,
      }),
      worker("dispatcher", dispatcher, {
        SITE_ADDRESS: { type: "text", value: address },
        ROUTES: releases,
        SITES: sites,
      }),
      worker("namespace", namespace),
    ],
  });
  context.after(() => local.dispose());

  /** Answers a request to the control Worker before that does, or after it. */
  let intercept: (
    path: string,
    send: () => Promise<Response>,
    body: string,
  ) => Promise<Response> = (_, send) => send();
  const send = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const request = new Request(input, init);
    const { host, pathname, href } = new URL(request.url);
    const control = host === new URL(url).host;
    if (!control && !projects.some((project) => hostname(project) === host))
      return send(input, init);
    const { method } = request;
    const body = method === "GET" ? "" : await request.text();
    const forward = async () => {
      const found = await local.getWorker(control ? "control" : "dispatcher");
      const answer = await found.fetch(
        new LocalRequest(href, {
          method,
          headers: [...request.headers],
          body: body || null,
        }),
      );
      return new Response(answer.status === 204 ? null : await answer.arrayBuffer(), {
        status: answer.status,
        headers: [...answer.headers],
      });
    };
    return control ? intercept(pathname, forward, body) : forward();
  }) satisfies typeof fetch);

  /** What the stack in `infra` tells the operator. */
  const installed = {
    accountId: target.accountId,
    name: installation,
    address,
    url,
    operatorToken: Redacted.make(operatorToken),
    projectKey: Redacted.make("project-key"),
    releases: "releases",
    workflowCode: "workflow-code",
    sites: "sites",
    runtimes: "runtimes",
    gateway: installation + "-gateway",
    workflowHost: installation + "-workflows",
    dispatcher: installation + "-dispatch",
    background: { worker: installation + "-background", url: "https://background.example" },
  };
  const control = createControl(url, operatorToken);
  const cloud = { ...installed, control, auth: { accountId: target.accountId, token: "token" } };
  const background = new FormData();
  background.set("metadata", JSON.stringify({ main_module: "worker.mjs", bindings: [] }));
  await cloudflare(cloud.auth, "/workers/scripts/" + cloud.background.worker, {
    method: "PUT",
    body: background,
  });
  account.buckets.set("releases", new Map());
  account.buckets.set("workflow-code", new Map());
  await fetch(url + "/cloud/initialize", {
    method: "POST",
    headers: { Authorization: "Bearer " + operatorToken },
  });
  // Miniflare refuses a browser's requests from another origin, so nobody can sign up here.
  const db = await local.getD1Database("STAFF_DB", "control");
  await db.exec("INSERT INTO cloud_organization VALUES ('club')");
  for (const project of projects)
    await db
      .prepare("INSERT INTO cloud_project (project, organization) VALUES (?, 'club')")
      .bind(project)
      .run();

  function database(project: string, kind: "deploy" | "data") {
    const name = `${siteId(installation, project)}-${kind}`;
    const found = [...account.databases.values()].find((entry) => entry.name === name);
    if (!found) throw new Error(`There is no ${name}.`);
    return found.db;
  }
  const uploaded = (project: string) =>
    [...account.scripts.keys()].filter((name) => name.startsWith(project + "-"));
  const visit = (project: string, path: string) => fetch(`https://${hostname(project)}${path}`);

  return {
    account,
    installed,
    control,
    deploy: (project: string, change: Change) =>
      deployRelease({ ...runtime, name: siteId(installation, project) }, change, async () =>
        cloudHost(cloud, project),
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
    visit,
    /** The project's deployment record as it is in its database. */
    record: (project: string) => database(project, "deploy"),
    data: (project: string) => database(project, "data"),
    interrupt(answer: typeof intercept) {
      intercept = answer;
      return () => {
        intercept = (_, send) => send();
      };
    },
  };
}
