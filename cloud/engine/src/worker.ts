import { type Engine as Methods, openEngine } from "@repo/cloud-projects";
import { env, WorkerEntrypoint } from "cloudflare:workers";

import type {} from "./bindings.ts";
import { guard } from "./door.ts";
import { uploadsTo } from "./uploads.ts";
import { usageOf } from "./usage.ts";

export { HostedTurnstile } from "./turnstile.ts";
export {
  HostedAudio,
  HostedWorkflows,
  HostedStorage,
  HostedMail,
  HostedReporting,
  HostedSearch,
  InstallationUsage,
} from "./usage.ts";

const files = { version: "version.txt", about: "about.json", files: "files.json" };

const { findUpload, ...engine } = openEngine({
  installation: env.INSTALLATION,
  account: env.ACCOUNT,
  token: env.TOKEN,
  builds: env.BUILDS,
  async bucketRemoved(projectId, previewId) {
    const usage = usageOf(env);
    while (!(await usage.closeBucket({ projectId, previewId }))) {
      // Continue in bounded transactions so other sites can still reserve space.
    }
  },
  directory: env.DIRECTORY,
  runtime: async (part) => {
    const found = await env.ASSETS.fetch(`https://runtime/${files[part]}`);
    if (!found.ok) throw new Error(`The engine was deployed without the Runtime's ${part}.`);
    return new Uint8Array(await found.arrayBuffer());
  },
});

const methods = guard({
  ...engine,
  updateUsageOwner: (owner, change) => usageOf(env).updateUsageOwner(owner, change),
  suspendUnassigned: (projectId) => usageOf(env).suspendUnassigned(projectId),
  readSiteUsage: (owners, days) => usageOf(env).readSiteUsage(owners, days),
  initializeMail: (limits) => usageOf(env).initializeMail(limits),
  mailAllowances: (...args) => usageOf(env).mailAllowances(...args),
  workflowAllowances: (...args) => usageOf(env).workflowAllowances(...args),
  workflowWarnings: () => usageOf(env).workflowWarnings(),
  mailWarnings: () => usageOf(env).mailWarnings(),
  audioWarnings: () => usageOf(env).audioWarnings(),
  audioAllowances: (...args) => usageOf(env).audioAllowances(...args),
  storageWarnings: () => usageOf(env).storageWarnings(),
  storageAllowances: (...args) => usageOf(env).storageAllowances(...args),
  searchWarnings: () => usageOf(env).searchWarnings(),
  searchAllowances: (...args) => usageOf(env).searchAllowances(...args),
  readBilling: (email, days, refresh) =>
    email === env.BILLING_OPERATOR?.trim().toLowerCase() && env.BILLING_TOKEN
      ? usageOf(env).readBilling(days, refresh)
      : Promise.resolve(null),
  pausedTransfers: () => usageOf(env).pausedTransfers(),
  uploadFile: uploadsTo(findUpload, env.BUILDS),
});

/**
 * Only the Cloud site can call these methods. It verifies the caller, including the email
 * checked against the optional billing delegation. If somebody takes the Cloud site over:
 *
 * - They could deploy code that reads project secrets, delete sites, change domains, access data
 *   and nominate the first owner of a Studio that has not yet been set up.
 * - With billing enabled they could read account usage and charges for the named operator.
 * - They couldn't read the tokens, so they can do nothing any more once the binding is cut.
 * - They couldn't reach anything else in the account. `door.ts` only lets in what has the form of an ID,
 *   a name or a hash, and Distilled makes each of them one part of a path.
 * - They couldn't give a site a binding of their choice. The engine makes those from its own list.
 *
 * Another installation in the same account has namespaces, a bucket and a directory of its own. The
 * engine takes the names of all three from its own settings, and nobody can name others.
 *
 * A call ends with the code that it began with, also if one of the two is deployed meanwhile. Deploy
 * this one first, and only add to what it can do.
 */
class Engine extends WorkerEntrypoint {
  /** HTTP requests must never reach the private Runtime assets. */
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
