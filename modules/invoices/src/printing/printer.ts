import { SaidSchema } from "@repo/definition/schema";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Retry printing from the saved document to avoid issuing a second number. */
export class PrintFailed extends Schema.TaggedError<PrintFailed, { readonly brand: unique symbol }>(
  "@repo/invoices/PrintFailed",
)("PrintFailed", {
  message: Schema.String,
  says: Schema.optionalKey(SaidSchema),
}) {}

/** Makes a PDF of a whole HTML page. */
export class Printer extends Context.Service<
  Printer,
  { readonly print: (page: string) => Effect.Effect<Uint8Array<ArrayBuffer>, PrintFailed> }
>()("@repo/invoices/Printer") {}
