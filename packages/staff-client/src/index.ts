export type { Input, Output, Tag } from "@repo/kernel/contract";

export { createStaffClient, type StaffClient } from "./client.ts";
export type { StaffCall } from "./contracts.ts";
export { StaffCallFailed, StaffRefusal } from "./errors.ts";
export type { UploadOptions } from "./upload.ts";
