import type { OperationsOf } from "@repo/module/contract";

import type { content } from "./staff/content.ts";
import type { entries } from "./staff/entries.ts";
import type { forms } from "./staff/forms.ts";
import type { media } from "./staff/media.ts";
import type { menus } from "./staff/menus.ts";
import type { oldAddresses, pages } from "./staff/old-addresses.ts";
import type { records, reports, tiles } from "./staff/records.ts";
import type { studio } from "./staff/site.ts";

/** What Studio can ask about the site and its data. Each operation says what it needs. */
export type DataStaffCall = OperationsOf<
  | typeof studio
  | typeof entries
  | typeof content
  | typeof media
  | typeof oldAddresses
  | typeof pages
  | typeof menus
  | typeof records
  | typeof reports
  | typeof tiles
  | typeof forms
>;

/** What one of them brings, as in `StaffInput<"records.list">`. */
export type StaffInput<Name extends DataStaffCall["_tag"]> = Extract<
  DataStaffCall,
  { readonly _tag: Name }
>["payloadSchema"]["Type"];
