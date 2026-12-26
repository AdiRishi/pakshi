import type { Bound } from "../src/bindings.ts";
import { shell } from "../src/shell.ts";

const restarting = shell<Bound>({ only: async () => ({ open: () => ({ fetch, wake }) }) });
const fetch = async () => new Response("Nobody asks it.");
const wake = async () => Infinity;

export default restarting.Entrance;

/**
 * An object that starts again in the middle of the first request that it gets for each address, as
 * it does when a deployment brings new code. It notes how often each request came.
 */
export class SiteObject extends restarting.SiteObject {
  override async fetch(request: Request) {
    const { pathname } = new URL(request.url);
    const { kv } = this.ctx.storage;
    const body = await request.text();
    const times = (kv.get<number>(pathname) ?? 0) + 1;
    kv.put(pathname, times);
    if (times === 1) {
      this.ctx.waitUntil(scheduler.wait(0).then(() => this.ctx.abort("It starts again.")));
      await scheduler.wait(10_000);
    }
    return Response.json({ times, body, isAgain: request.headers.has("Pakshi-Again") });
  }
}
