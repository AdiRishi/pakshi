import { problemOf, writeLine } from "@repo/module/log";
import { WorkerEntrypoint } from "cloudflare:workers";

import { type Basin, basin, type Scope } from "./basin.ts";
import type { Period, View } from "./contract.ts";
import type { VisitsBinding } from "./runtime.ts";

/** A private service. Only its operator has the pipeline binding and the SQL read credential. */
export default class Visits extends WorkerEntrypoint<Basin, Scope> implements VisitsBinding {
  async collect(view: View | null, timeZone: string) {
    try {
      await basin(this.env, this.ctx.props, Date.now, fetch).collect(view, timeZone);
    } catch (error) {
      writeLine("warn", { what: "Visit delivery failed", request: null, ...problemOf(error) });
      throw new Error("Visit delivery failed.");
    }
  }

  async look(period: Period, timeZone: string) {
    try {
      return await basin(this.env, this.ctx.props, Date.now, fetch).look(period, timeZone);
    } catch (error) {
      writeLine("warn", { what: "Visit report failed", request: null, ...problemOf(error) });
      throw new Error("Visit report failed.");
    }
  }
}
