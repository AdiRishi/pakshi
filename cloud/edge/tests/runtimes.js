// Stands in for the namespace RUNTIMES, with the real Runtime of one project behind it.
import { exports, RpcTarget, WorkerEntrypoint } from "cloudflare:workers";

import { SiteObject as RuntimeSiteObject } from "./runtime.js";

export { default as Runtime } from "./runtime.js";

export class SiteObject extends RuntimeSiteObject {
  cancelAlarm() {
    return this.ctx.storage.deleteAlarm();
  }
}

class Opened extends RpcTarget {
  constructor(runtime) {
    super();
    this.runtime = runtime;
  }
  backup(...args) {
    return this.runtime.backup(...args);
  }
  fetch(...request) {
    return this.runtime.fetch(...request);
  }
}

export default class extends WorkerEntrypoint {
  cancelAlarm(name) {
    return this.env.OBJECT.getByName(name).cancelAlarm();
  }

  get(script, { props = {} } = {}) {
    if (script !== "try-walks--pakshi") throw new Error("Worker not found.");
    return new Opened(exports.Runtime({ props }));
  }
}
