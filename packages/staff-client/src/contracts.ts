import type { ImportCall } from "@repo/data/contract/importing";
import type { activity, attention, find, jobs, notes, receivers } from "@repo/kernel/contract";
import type { OperationsOf, StaffOperationsOf } from "@repo/module/contract";
import type { StaffCall as ModulesCall } from "@repo/modules/contracts";
import type { signIn } from "@repo/staff/contract";

export type BrowserCall =
  | ModulesCall
  // The kernel is no module, so it stands beside them.
  | StaffOperationsOf<
      | typeof activity
      | typeof attention
      | typeof find
      | typeof jobs
      | typeof receivers
      | typeof notes
    >;

// Only `pakshi import` can ask these. Studio's own address doesn't answer them.
export type StaffCall = BrowserCall | ImportCall;
export type SignInCall = OperationsOf<typeof signIn>;
