import type { AccessStaffCalls } from "@repo/access/contract";
import type { AccountsStaffCalls } from "@repo/accounts/contract";
import type { ImportCalls } from "@repo/data/contract/importing";
import type { DataStaffCalls } from "@repo/data/contract/staff";
import type { FileStaffCalls } from "@repo/files/contract";
import type { ColourStaffCalls } from "@repo/pages/contract";
import type { PaymentsStaffCalls } from "@repo/payments/contract/staff";
import type { AttentionCalls } from "@repo/runtime/contract";
import type { ShopStaffCalls } from "@repo/shop/contract/staff";
import type { SignInCalls, StaffCalls } from "@repo/staff/contract";

/** The calls that the contracts of the modules describe, by name. */
type CallsOf<Group extends { readonly requests: ReadonlyMap<string, unknown> }> =
  Group["requests"] extends ReadonlyMap<string, infer One> ? One : never;

/** Every module with calls for staff has its contract here. */
export type StaffCall =
  | CallsOf<typeof StaffCalls>
  | CallsOf<typeof AttentionCalls>
  | CallsOf<typeof DataStaffCalls>
  | CallsOf<typeof AccountsStaffCalls>
  | CallsOf<typeof AccessStaffCalls>
  | CallsOf<typeof PaymentsStaffCalls>
  | CallsOf<typeof FileStaffCalls>
  | CallsOf<typeof ColourStaffCalls>
  | CallsOf<typeof ShopStaffCalls>
  // Only `pakshi import` can ask these. Studio's own address doesn't answer them.
  | CallsOf<typeof ImportCalls>;
export type SignInCall = CallsOf<typeof SignInCalls>;

interface Described {
  readonly _tag: string;
  readonly payloadSchema: { readonly Encoded: unknown };
  readonly successSchema: { readonly Encoded: unknown };
}
type Named<Calls, Tag> = Extract<Calls, { readonly _tag: Tag }>;

export type Tag<Calls> = Calls extends Described ? Calls["_tag"] : never;
export type Input<Calls, Name> =
  Named<Calls, Name> extends Described ? Named<Calls, Name>["payloadSchema"]["Encoded"] : never;
export type Output<Calls, Name> =
  Named<Calls, Name> extends Described ? Named<Calls, Name>["successSchema"]["Encoded"] : never;
