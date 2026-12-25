import { calls } from "@repo/runtime/contract";

import { contentCalls } from "./staff/content.ts";
import { recordCalls } from "./staff/records.ts";
import { siteCalls } from "./staff/site.ts";

/** What Studio can ask about the site and its data. Each call says which area it needs. */
export const DataStaffCalls = calls(...siteCalls, ...contentCalls, ...recordCalls);
