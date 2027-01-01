export type { Input, Output, Tag } from "@repo/module/contract";

export type { BrowserClient, ModuleActionReview, RecordControls } from "./browser.ts";
export {
  createBrowserClient,
  createStaffClient,
  type ManyResult,
  type StaffClient,
} from "./client.ts";
export type { StaffCall } from "./contracts.ts";
export { StaffCallFailed, StaffRefusal, UploadCanceled } from "./errors.ts";
export {
  decide,
  type Decision,
  type DecisionKey,
  type Outcome,
  type RecordedCall,
} from "./recovery.ts";
export type { UploadOptions } from "./upload.ts";
