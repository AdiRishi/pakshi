import type { Bound } from "../src/bindings.ts";
import { shell } from "../src/shell.ts";

/**
 * An object that starts again in the middle of the first request that it gets for each address, as
 * it does when a deployment brings new code. It notes how often each request came.
 */
const restarting = shell<Bound>({
  only: async () => ({
    open: ({ storage: { kv }, restart }) => ({
      async fetch(request) {
        const { pathname } = new URL(request.url);
        const body = await request.text();
        const times = (kv.get<number>(pathname) ?? 0) + 1;
        kv.put(pathname, times);
        if (times === 1) {
          restart();
          await scheduler.wait(10_000);
        }
        return Response.json({ times, body, isAgain: request.headers.has("Pakshi-Again") });
      },
    }),
  }),
});

export default restarting.Entrance;
export const SiteObject = restarting.SiteObject;
