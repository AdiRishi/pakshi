import type { AccessStaffCalls } from "@repo/access/contract";
import type { AccountsStaffCalls } from "@repo/accounts/contract";
import type { ImportCalls } from "@repo/data/contract/importing";
import type { DataStaffCalls } from "@repo/data/contract/staff";
import type { FileStaffCalls } from "@repo/files/contract";
import type { AttentionCalls } from "@repo/kernel/contract";
import type { CallsOf } from "@repo/module/contract";
import type { PaymentsStaffCalls } from "@repo/payments/contract/staff";
import type { ShopStaffCalls } from "@repo/shop/contract/staff";
import type { SignInCalls, StaffCalls } from "@repo/staff/contract";
import type { TranscriptStaffCalls } from "@repo/transcripts/contract";

/** Every module with calls for staff has its contract here. */
export type StaffCall =
  | CallsOf<typeof StaffCalls>
  | CallsOf<typeof AttentionCalls>
  | CallsOf<typeof DataStaffCalls>
  | CallsOf<typeof AccountsStaffCalls>
  | CallsOf<typeof AccessStaffCalls>
  | CallsOf<typeof PaymentsStaffCalls>
  | CallsOf<typeof FileStaffCalls>
  | CallsOf<typeof ShopStaffCalls>
  | CallsOf<typeof TranscriptStaffCalls>
  // Only `pakshi import` can ask these. Studio's own address doesn't answer them.
  | CallsOf<typeof ImportCalls>;
export type SignInCall = CallsOf<typeof SignInCalls>;
