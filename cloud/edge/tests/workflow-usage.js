import { WorkerEntrypoint } from "cloudflare:workers";

export default class extends WorkerEntrypoint {
  async start({ project, previewId, token, restart, previous, existing }) {
    const pool = project + (previewId ? "/previews" : "/live");
    const { BUILDS } = this.env;
    if (await BUILDS.head(pool + "/down")) throw new Error("Meter unavailable");
    if ((await BUILDS.head(pool + "/paused")) || previous?.amount === 300) return "wait";
    if (existing >= 2000) return "full";
    await BUILDS.put("slots/" + token, pool + (restart ? "/restart" : "/start"));
    return "start";
  }
  async end(token) {
    await this.env.BUILDS.delete("slots/" + token);
  }
}
