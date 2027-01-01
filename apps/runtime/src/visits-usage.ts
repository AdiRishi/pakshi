import type { SiteStorage } from "@repo/module/runtime";
import { recordReporting, type ReportingObservation } from "@repo/module/usage";
import type { VisitsBinding } from "@repo/visits/runtime";

import { type Bound, isStandalone } from "./bindings.ts";
import { logFailure, recordOrLog } from "./failures.ts";

const unrecorded = "Couldn't record reporting usage";

export function meteredVisits(
  bound: Bound,
  storage: SiteStorage,
  waitUntil: (work: Promise<unknown>) => void,
): VisitsBinding | undefined {
  const { VISITS: service, HOSTED_REPORTING: host } = bound;
  if (!service) return;
  const local = isStandalone(bound);
  let pending: ReportingObservation[] = [];
  function observe(rows: readonly ReportingObservation[] | void) {
    if (!rows?.length) return;
    recordOrLog(unrecorded, () => {
      if (local) storage.transactionSync(() => recordReporting(storage.sql, rows));
      else if (host) {
        // Never wait for installation usage on the visitor's request. Lost replies cannot be retried.
        if (!pending.length) {
          const batch = pending;
          waitUntil(
            scheduler
              .wait(1000)
              .then(async () => {
                if (pending === batch) pending = [];
                await host.record(batch);
              })
              .catch((error) => logFailure("warn", unrecorded, error)),
          );
        }
        pending.push(...rows);
        if (pending.length >= 128) pending = [];
      }
    });
  }
  return {
    async collect(view, zone, occurredAt) {
      observe(await service.collect(view, zone, occurredAt));
    },
    async explore(input, zone, identity) {
      const { observations, ...result } = await service.explore(input, zone, identity);
      observe(observations);
      return result;
    },
    async look(period, zone) {
      const { observations, ...report } = await service.look(period, zone);
      observe(observations);
      return report;
    },
  };
}
