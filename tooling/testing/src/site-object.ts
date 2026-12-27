import type { SiteStorage } from "@repo/module/runtime";
import { runInDurableObject } from "cloudflare:test";
import { DurableObject, env } from "cloudflare:workers";

declare global {
  namespace Cloudflare {
    interface Env {
      OBJECT: DurableObjectNamespace<SiteObject>;
    }
  }
}

/** An object with a site's database and nothing else. The tests bring the modules. */
export class SiteObject extends DurableObject {}

export default { fetch: () => new Response(null, { status: 404 }) };

/** Opens a fresh site and runs each callback inside its object. */
export function openObject() {
  const id = env.OBJECT.newUniqueId();
  // A stub belongs to its caller. A module can call back into the site from inside the object.
  return <A>(work: (storage: SiteStorage) => A | Promise<A>) =>
    runInDurableObject(env.OBJECT.get(id), (_, { storage }) => work(storage));
}
