import { openEngine, type Project } from "@repo/cloud-projects";
import { env, WorkerEntrypoint } from "cloudflare:workers";

import type {} from "./bindings.ts";
import { uploadFile } from "./uploads.ts";

const files = { version: "version.txt", about: "about.json", files: "files.json" };

const engine = openEngine({
  installation: env.INSTALLATION,
  account: env.ACCOUNT,
  token: env.TOKEN,
  builds: env.BUILDS,
  directory: env.DIRECTORY,
  runtime: async (part) => {
    const found = await env.ASSETS.fetch(`https://runtime/${files[part]}`);
    if (!found.ok) throw new Error(`The engine was deployed without the Runtime's ${part}.`);
    return new Uint8Array(await found.arrayBuffer());
  },
});

const methods = {
  ...engine,
  uploadFile: (project: Project, build: string, file: Parameters<typeof uploadFile>[4]) =>
    uploadFile(engine, env.BUILDS, project, build, file),
};

type Methods = typeof methods;

/**
 * Only the Cloud site is bound to it, and it has no address. It believes the Cloud site about who may
 * do what, and never takes a script, a path or a query for Cloudflare from it.
 */
class Engine extends WorkerEntrypoint {
  /** Cloudflare refuses a Worker that answers no event at all. */
  override fetch() {
    return new Response("Not found", { status: 404 });
  }
}
// Another Worker can only call what is on the prototype.
Object.assign(Engine.prototype, methods);
// SAFETY: It has them since the line above.
export default Engine as new (
  ...args: ConstructorParameters<typeof Engine>
) => InstanceType<typeof Engine> & Methods;
