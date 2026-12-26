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

/** An object with a database and nothing else. The tests bring the code. */
export class SiteObject extends DurableObject {}

/** Runs something inside the object, where its database can be used. */
export const inObject = <A>(work: (storage: SiteStorage) => A | Promise<A>) =>
  runInDurableObject(env.OBJECT.get(env.OBJECT.idFromName("site")), (_, { storage }) =>
    work(storage),
  );
