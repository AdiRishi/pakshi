import { calls } from "@repo/runtime/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import { contentCalls } from "./staff/content.ts";
import { entryCalls } from "./staff/entries.ts";
import { recordCalls } from "./staff/records.ts";
import { siteCalls } from "./staff/site.ts";

/** What Studio can ask about the site and its data. Each call says which area it needs. */
export const DataStaffCalls = calls(...siteCalls, ...entryCalls, ...contentCalls, ...recordCalls);

type StaffCall = RpcGroup.Rpcs<typeof DataStaffCalls>;
/** What one of these calls brings, as in `StaffInput<"records.list">`. */
export type StaffInput<Name extends StaffCall["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<StaffCall, Name>
>;
