import { type Engine as Methods, openEngine } from "@repo/cloud-projects";
import { env, WorkerEntrypoint } from "cloudflare:workers";

import type {} from "./bindings.ts";
import { uploadsTo } from "./uploads.ts";

const files = { version: "version.txt", about: "about.json", files: "files.json" };

const { findUpload, ...engine } = openEngine({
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

const methods: Methods = { ...engine, uploadFile: uploadsTo(findUpload, env.BUILDS) };

/**
 * Only the Cloud site is bound to it, and it has no address. It knows no people, and believes the Cloud
 * site about who may do what. If somebody takes the Cloud site over:
 *
 * - They could do to every project what a lead can: deploy, delete, change secrets and domains, and get
 *   a way into its data and its Studio.
 * - They couldn't read the token, so they can do nothing any more once the binding is cut.
 * - They couldn't reach anything else in the account. The engine takes a project, a build or a domain,
 *   and never a script, a path or a query for Cloudflare.
 * - They couldn't give a site a binding of their choice. The engine makes those from its own list.
 *
 * A call ends with the code that it began with, also if one of the two is deployed meanwhile. Deploy
 * this one first, and only add to what it can do.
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
