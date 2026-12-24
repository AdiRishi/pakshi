import { defineJob } from "@pakshi/runtime";
import * as Schema from "effect/Schema";

const Sale = Schema.Struct({ checkoutId: Schema.String });

/** Asks the provider about a checkout that is still open, or closes one whose time has run out. */
export const Check = defineJob("check", Sale);
/** Brings what the buyer has in line with what they paid and got back. */
export const Deliver = defineJob("deliver", Sale);
/** Sends or follows up the refunds that the provider has not settled. */
export const CheckRefunds = defineJob("check-refunds", Sale);
/** Starts what is still to be done for sales that wait, or whose job was lost. */
export const Resume = defineJob("resume", Schema.Null);
