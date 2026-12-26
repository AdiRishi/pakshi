// Stands in for the namespace RUNTIMES, with the real Runtime of one project behind it.
import { exports, RpcTarget, WorkerEntrypoint } from "cloudflare:workers";

export { default as Runtime, SiteObject } from "./runtime.js";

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
  get(_project, { props = {} } = {}) {
    return new Opened(exports.Runtime({ props }));
  }
}
