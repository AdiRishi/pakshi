import type { access } from "@repo/access/contract";
import type { accounts } from "@repo/accounts/contract";
import type { ImportCall } from "@repo/data/contract/importing";
import type { DataStaffCall } from "@repo/data/contract/staff";
import type { email } from "@repo/email/contract";
import type { files } from "@repo/files/contract";
import type { invoices } from "@repo/invoices/contract";
import type { activity, attention, find, jobs } from "@repo/kernel/contract";
import type { CallsOf, OperationsOf, StaffOperationsOf } from "@repo/module/contract";
import type { money } from "@repo/payments/contract/staff";
import type { ShopStaffCalls } from "@repo/shop/contract/staff";
import type { own, signIn, team, views } from "@repo/staff/contract";
import type { transcripts } from "@repo/transcripts/contract";

/** Every module with calls for staff has its contract here. */
export type StaffCall =
  | StaffOperationsOf<typeof own>
  | StaffOperationsOf<typeof team>
  | StaffOperationsOf<typeof views>
  | StaffOperationsOf<typeof attention>
  | StaffOperationsOf<typeof jobs>
  | StaffOperationsOf<typeof activity>
  | StaffOperationsOf<typeof find>
  | DataStaffCall
  | StaffOperationsOf<typeof accounts>
  | StaffOperationsOf<typeof access>
  | StaffOperationsOf<typeof invoices>
  | StaffOperationsOf<typeof money>
  | StaffOperationsOf<typeof email>
  | StaffOperationsOf<typeof files>
  | CallsOf<typeof ShopStaffCalls>
  | StaffOperationsOf<typeof transcripts>
  // Only `pakshi import` can ask these. Studio's own address doesn't answer them.
  | ImportCall;
export type SignInCall = OperationsOf<typeof signIn>;
