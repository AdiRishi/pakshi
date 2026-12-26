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

/** Runs something inside the site's object, where its database can be used. */
export const inObject = <A>(work: (storage: SiteStorage) => A | Promise<A>) =>
  runInDurableObject(env.OBJECT.get(env.OBJECT.idFromName("site")), (_, { storage }) =>
    work(storage),
  );
