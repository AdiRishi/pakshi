import { SaidSchema } from "@repo/definition/schema";
import * as Schema from "effect/Schema";

/** Why a job is given up at once, and why staff can only dismiss it. */
export class CantRunAgain extends Schema.TaggedError<
  CantRunAgain,
  { readonly brand: unique symbol }
>("@repo/kernel/CantRunAgain")("CantRunAgain", { message: Schema.String, says: SaidSchema }) {}
