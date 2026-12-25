import type { Module } from "@repo/module/runtime";
import * as Layer from "effect/Layer";

import {
  accessCallsLayer,
  AccessJobs,
  accessJobsLayer,
  accessStaffLayer,
  expiredJob,
} from "./calls.ts";
import { AccessCalls, AccessStaffCalls } from "./contract/index.ts";
import { accessServiceLayer } from "./grants.ts";
import { migrations } from "./tables.ts";

export const accessModule: Module = {
  id: "access",
  migrations,
  calls: AccessCalls,
  staff: AccessStaffCalls,
  jobs: AccessJobs,
  schedules: ({ accounts }) =>
    accounts
      ? [
          {
            name: "access.compare_expired",
            job: expiredJob._tag,
            payload: {},
            cron: "*/5 * * * *",
            timeZone: "UTC",
          },
        ]
      : [],
};

/** Needs `CurrentAccount` and `Accounts`. */
export const accessLayer = Layer.mergeAll(
  accessCallsLayer,
  accessStaffLayer,
  accessJobsLayer,
  accessServiceLayer,
);
