import { SiteObject as RuntimeObject } from "../src/worker.ts";

export { default } from "../src/worker.ts";

/** Lose the first reply for each marked request after SQLite has committed the work. */
export class SiteObject extends RuntimeObject {
  override async fetch(request: Request) {
    const lose = request.headers.get("Lose-Reply");
    const response = await super.fetch(request);
    const { storage } = this.ctx;
    if (lose && !storage.kv.get(lose)) {
      storage.kv.put(lose, true);
      await storage.sync();
      this.ctx.abort("New code arrived.");
    }
    return response;
  }
}
