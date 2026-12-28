import { ProviderUnclear } from "@repo/payments/provider";
import { ask, hideSecrets, understand } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { MipsSettings } from "./settings.ts";

/** mIPS read the request and said no. */
export class MipsDeclined extends Schema.TaggedError<
  MipsDeclined,
  { readonly brand: unique symbol }
>("@repo/mips/MipsDeclined")("MipsDeclined", {
  message: Schema.String,
  missingOrder: Schema.Boolean,
}) {}

// We only have the text of operation_details to distinguish refusals. See https://docs.mips.mu/
const keyRefused = /authenti/iu;
const orderNotFound = /^order not found[.]?$/iu;

const Failure = Schema.Struct({
  operation_status: Schema.Literal("fail"),
  operation_details: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const readFailure = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Failure,
      // `load_payment_zone` wraps its answer.
      Schema.Struct({ answer: Failure }),
      // `decrypt_imn_data`
      Schema.Struct({ status: Schema.Literal("fail") }),
    ]),
  ),
);

/** Only an explicit refusal from mIPS establishes that the operation failed. */
function refusalIn(text: string) {
  const failure = Option.getOrNull(readFailure(text));
  if (!failure) return null;
  const { operation_details: details } =
    "answer" in failure ? failure.answer : "operation_status" in failure ? failure : {};
  return details ?? "no";
}

type Path = "load_payment_zone" | "orders_management" | "decrypt_imn_data";
export type MipsApi = ReturnType<typeof mipsApi>;

/**
 * https://github.com/nadimattari/mips quotes the documentation for the payment zone and the notices.
 * The instructions of `orders_management` come from the version that mIPS showed to merchants.
 */
export function mipsApi(settings: MipsSettings) {
  const authentify = {
    id_merchant: Redacted.value(settings.MIPS_MERCHANT_ID),
    id_entity: Redacted.value(settings.MIPS_ENTITY_ID),
    id_operator: Redacted.value(settings.MIPS_OPERATOR_ID),
    operator_password: Redacted.value(settings.MIPS_OPERATOR_PASSWORD),
  };
  return Effect.fnUntraced(function* <S extends Schema.ConstraintDecoder<unknown>>(
    path: Path,
    fields: Readonly<Record<string, Schema.Json>>,
    schema: S,
  ) {
    const { ok, text } = yield* ask(
      "mIPS",
      HttpClientRequest.post(`https://api.mips.mu/api/${path}`).pipe(
        HttpClientRequest.basicAuth(settings.MIPS_USERNAME, settings.MIPS_PASSWORD),
        // The documentation requires one.
        HttpClientRequest.setHeader("User-Agent", "Pakshi"),
        HttpClientRequest.bodyJsonUnsafe({ authentify, ...fields }),
      ),
      refusalIn,
    );
    const refusal = refusalIn(text);
    if (!ok && refusal === null)
      return yield* new ProviderUnclear({
        message: "mIPS did not give a readable answer.",
        keyRefused: false,
      });
    if (refusal === null) return yield* understand("mIPS", schema, text);
    const details = hideSecrets(refusal);
    const missingOrder = orderNotFound.test(details);
    const message = `mIPS says: ${details}`;
    if (keyRefused.test(refusal)) return yield* new ProviderUnclear({ message, keyRefused: true });
    return yield* new MipsDeclined({ message, missingOrder });
  });
}
