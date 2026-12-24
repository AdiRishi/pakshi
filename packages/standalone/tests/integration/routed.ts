import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, request } from "node:http";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { attempt, type Host } from "@repo/deploy";
import { jobQueues } from "@repo/provision";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";

import { freePort, target } from "./ports.ts";

interface Pair {
  readonly release: string;
  readonly site: number;
  readonly runtime: number;
}

/**
 * A host that gives each attempt its own Workers with new names, and has one route that says which
 * pair people reach. Cloudflare has no versions for Workers in a dispatch namespace, so Pakshi
 * Cloud works like this.
 */
export async function routedAccount() {
  let route: Pair | undefined;
  const runtimes = new Map<string, number>();
  const proxy = async (choose: (runtime: string) => number | undefined) => {
    const origin = await freePort();
    const server = createServer((incoming, answer) => {
      const port = choose(String(incoming.headers["x-pakshi-version"] ?? ""));
      if (!port) return answer.writeHead(503).end();
      const { method, url: path, headers } = incoming;
      const sent = request({ host: "localhost", port, method, path, headers }, (reply) => {
        answer.writeHead(reply.statusCode ?? 502, reply.rawHeaders);
        reply.pipe(answer);
      });
      sent.on("error", () => answer.writeHead(502).end());
      return incoming.pipe(sent);
    }).listen(origin, "localhost");
    await once(server, "listening");
    return { server, origin: "http://localhost:" + origin };
  };
  const sites = await proxy(() => route?.site);
  const staff = await proxy((runtime) => (runtime ? runtimes.get(runtime) : route?.runtime));

  /** The host's half of one attempt. */
  function workers(): Pick<Host, "environment" | "runtimeWorker" | "switchTo" | "siteRelease"> {
    const id = randomUUID();
    let next: Pair | undefined;
    const environment = target.name + "-runtime";
    return {
      environment,
      runtimeWorker: Effect.fnUntraced(function* ({ revision, deployment, id: release }, props) {
        const runtime = yield* attempt(freePort);
        const site = yield* attempt(freePort);
        next = { release, runtime, site };
        const name = `runtime-${id}`;
        runtimes.set(name, runtime);
        const { jobs } = yield* jobQueues(target.name);
        const worker = yield* Cloudflare.Worker("Runtime-" + id, {
          ...props,
          name,
          dev: { port: runtime, strictPort: true },
          env: {
            ...props.env,
            JOBS: jobs,
            STAFF_ORIGIN: staff.origin,
            STAFF_PROJECT: target.name,
            STAFF_SECRET: yield* Alchemy.makeRandom("StaffSecret"),
            PAKSHI_VERSION: { id: name },
          },
        });
        return {
          id: Output.map(worker.workerId, () => name),
          site: Effect.fnUntraced(function* ({ release, worker: props }) {
            const { workerId } = yield* Cloudflare.Worker("Site-" + id, {
              ...props,
              name: `site-${id}`,
              dev: { port: site, strictPort: true },
              env: {
                ...props.env,
                PAKSHI: Cloudflare.WorkerEntrypoint(worker, {
                  entrypoint: "SiteApi",
                  props: { release, schema: revision, deployment },
                }),
              },
            });
            return { id: workerId };
          }),
        };
      }),
      siteRelease: async () => route?.release,
      async switchTo(release) {
        if (next?.release !== release) throw new Error("The route is for another release.");
        route = next;
      },
    };
  }
  return {
    site: sites.origin,
    staff: staff.origin,
    workers,
    /** The ports of the Workers that still run. */
    running: () => [...runtimes.values()],
    close: () => {
      sites.server.close();
      staff.server.close();
    },
  };
}
