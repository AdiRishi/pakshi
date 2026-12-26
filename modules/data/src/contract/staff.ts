import { calls } from "@repo/module/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import { contentCalls } from "./staff/content.ts";
import { entryCalls } from "./staff/entries.ts";
import { formCalls } from "./staff/forms.ts";
import { mediaCalls } from "./staff/media.ts";
import { menuCalls } from "./staff/menus.ts";
import { oldAddressCalls } from "./staff/old-addresses.ts";
import { recordCalls } from "./staff/records.ts";
import { siteCalls } from "./staff/site.ts";

/** What Studio can ask about the site and its data. Each call says what it needs. */
export const DataStaffCalls = calls(
  ...siteCalls,
  ...entryCalls,
  ...contentCalls,
  ...mediaCalls,
  ...oldAddressCalls,
  ...menuCalls,
  ...recordCalls,
  ...formCalls,
);

type StaffCall = RpcGroup.Rpcs<typeof DataStaffCalls>;
/** What one of these calls brings, as in `StaffInput<"records.list">`. */
export type StaffInput<Name extends StaffCall["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<StaffCall, Name>
>;
