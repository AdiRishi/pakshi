// A preview Worker reached through the local stand-in for the dispatch namespace.
import { RpcTarget, WorkerEntrypoint } from "cloudflare:workers";

class School extends RpcTarget {
  constructor(script, bucket) {
    super();
    this.script = script;
    this.bucket = bucket;
  }
  async runWorkflow({ instanceId }, step) {
    await step.do("Reserve the lesson", {}, async () => {
      await this.bucket.put(this.script + "/booked", instanceId);
    });
    await step.waitForEvent("Wait for class", { type: "class" });
    await step.do("Send reminder", {}, async () => {
      await this.bucket.put(this.script + "/reminder", instanceId);
    });
  }
}

export default class extends WorkerEntrypoint {
  get(script) {
    return new School(script, this.env.BUILDS);
  }
}
