import { problemOf, writeLine } from "@repo/module/log";
import type { ReportingObservation } from "@repo/module/usage";
import { WorkerEntrypoint } from "cloudflare:workers";

import { type Basin, basin, type Scope } from "./basin.ts";
import type { Period } from "./contract.ts";
import type { Observation } from "./events.ts";
import type { Query } from "./questions.ts";
import { missing, windowOf } from "./report.ts";
import type { VisitsBinding } from "./runtime.ts";

/** A private service. Only its operator has the pipeline binding and the SQL read credential. */
export default class Visits extends WorkerEntrypoint<Basin, Scope> implements VisitsBinding {
  // Cloudflare requires an event handler on the default export, even for an RPC-only service.
  override fetch() {
    return new Response(null, { status: 404 });
  }

  async collect(view: Observation | null, timeZone: string, occurredAt?: number) {
    const observations: ReportingObservation[] = [];
    try {
      await basin(this.env, this.ctx.props, Date.now, fetch, (row) =>
        observations.push(row),
      ).collect(view, timeZone, occurredAt);
      return observations;
    } catch (error) {
      writeLine("warn", { what: "Visit delivery failed", request: null, ...problemOf(error) });
      throw new Error("Visit delivery failed.");
    }
  }

  async explore(query: Query, timeZone: string, identity: boolean) {
    const observations: ReportingObservation[] = [];
    try {
      const report = await basin(this.env, this.ctx.props, Date.now, fetch, (row) =>
        observations.push(row),
      ).explore(query, timeZone, identity);
      return { ...report, observations };
    } catch (error) {
      writeLine("warn", { what: "Event report failed", request: null, ...problemOf(error) });
      return { status: "unavailable", series: null, observations } as const;
    }
  }

  async look(period: Period, timeZone: string) {
    const observations: ReportingObservation[] = [];
    try {
      const report = await basin(this.env, this.ctx.props, Date.now, fetch, (row) =>
        observations.push(row),
      ).look(period, timeZone);
      return { ...report, observations };
    } catch (error) {
      writeLine("warn", { what: "Visit report failed", request: null, ...problemOf(error) });
      return { ...missing(windowOf(period, timeZone, Date.now()), "unavailable"), observations };
    }
  }
}
