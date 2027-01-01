import type { Bound } from "../src/bindings.ts";
import { open } from "../src/runtime.ts";
import { type Host, shell } from "../src/shell.ts";

/** Says in each answer which of the versions gave it. */
const load = async () => ({
  open(host: Host<Bound>) {
    const runtime = open(host);
    const deferred = Promise.withResolvers<void>();
    return {
      ...runtime,
      async fetch(request: Request) {
        const { pathname } = new URL(request.url);
        if (pathname === "/defer") {
          host.waitUntil(deferred.promise);
          return new Response();
        }
        if (pathname === "/finish") {
          deferred.resolve();
          return new Response();
        }
        const answer = await runtime.fetch(request);
        const named = new Response(answer.body, answer);
        named.headers.set("Answered-By", host.version);
        return named;
      },
    };
  },
});

/** A Runtime Worker as a deployment leaves it while it prepares the next version: with two. */
const both = shell<Bound>({
  before: load,
  next: async () => ({ ...(await load()), enforcesStaffScope: true }),
});

export default both.Entrance;
export const SiteObject = both.SiteObject;
