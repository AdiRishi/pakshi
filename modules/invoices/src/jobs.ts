import { job } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** Puts a document and its PDF into the bucket. */
export const keepJob = job("invoices.keep", { id: Schema.String, number: Schema.String });
/** Registers a numbered document with the authority installed in the site. */
export const registerJob = job("invoices.register", { id: Schema.String, number: Schema.String });
/** Reconnects an unfinished submission to its authority after a restore. */
export const resumeJob = job("invoices.resume_registration", {
  id: Schema.String,
  number: Schema.String,
});
/** Issues what waits for its number. */
export const catchUpJob = job("invoices.catch_up", {});
/** Looks after what was left behind, and forgets what the law lets us forget. */
export const tidyJob = job("invoices.tidy", {});
