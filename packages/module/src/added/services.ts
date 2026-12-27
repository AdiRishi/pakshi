import * as Context from "effect/Context";
import type * as HttpClient from "effect/http/HttpClient";

import { Call as RuntimeCall } from "../calls/call.ts";
import type { Database } from "../database/database.ts";
import { Jobs as RuntimeJobs } from "../jobs/jobs.ts";
import { Modules as RuntimeModules } from "../operations/modules.ts";
import { Site as RuntimeSite } from "../site-code.ts";

type InstalledCall = Omit<RuntimeCall["Service"], "after">;
type InstalledJobs = Pick<RuntimeJobs["Service"], "send" | "save">;
type InstalledModules = Pick<RuntimeModules["Service"], "ask">;
type InstalledSite = Pick<RuntimeSite["Service"], "address">;

// Shared helpers look up the same keys in the module's own Effect context.
export class Call extends Context.Service<Call, InstalledCall>()(RuntimeCall.key) {}
export class Jobs extends Context.Service<Jobs, InstalledJobs>()(RuntimeJobs.key) {}
export class Modules extends Context.Service<Modules, InstalledModules>()(RuntimeModules.key) {}
export class Site extends Context.Service<Site, InstalledSite>()(RuntimeSite.key) {}

export type GivenServices = Database | HttpClient.HttpClient | Jobs | Modules | Site;
