import type { access } from "@repo/access/contract";
import type { AccountsStaffCalls } from "@repo/accounts/contract";
import type { ImportCalls } from "@repo/data/contract/importing";
import type { DataStaffCalls } from "@repo/data/contract/staff";
import type { email } from "@repo/email/contract";
import type { FileStaffCalls } from "@repo/files/contract";
import type { invoices } from "@repo/invoices/contract";
import type { activity, AttentionCalls, find } from "@repo/kernel/contract";
import type { CallsOf, OperationsOf, StaffOperationsOf } from "@repo/module/contract";
import type { PaymentsStaffCalls } from "@repo/payments/contract/staff";
import type { ShopStaffCalls } from "@repo/shop/contract/staff";
import type { own, signIn, team, views } from "@repo/staff/contract";
import type { transcripts } from "@repo/transcripts/contract";

/** Every module with calls for staff has its contract here. */
export type StaffCall =
  | StaffOperationsOf<typeof own>
  | StaffOperationsOf<typeof team>
  | StaffOperationsOf<typeof views>
  | CallsOf<typeof AttentionCalls>
  | StaffOperationsOf<typeof activity>
  | StaffOperationsOf<typeof find>
  | CallsOf<typeof DataStaffCalls>
  | CallsOf<typeof AccountsStaffCalls>
  | StaffOperationsOf<typeof access>
  | StaffOperationsOf<typeof invoices>
  | CallsOf<typeof PaymentsStaffCalls>
  | StaffOperationsOf<typeof email>
  | CallsOf<typeof FileStaffCalls>
  | CallsOf<typeof ShopStaffCalls>
  | StaffOperationsOf<typeof transcripts>
  // Only `pakshi import` can ask these. Studio's own address doesn't answer them.
  | CallsOf<typeof ImportCalls>;
export type SignInCall = OperationsOf<typeof signIn>;
