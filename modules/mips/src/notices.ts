import { type Notice, NoticeForged, type ProviderUnclear } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { MipsApi } from "./api.ts";
import { checkoutOf } from "./reference.ts";
import type { MipsSettings } from "./settings.ts";

const Message = Schema.Struct({ crypted_callback: Schema.NonEmptyString });
const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(Message));

/** mIPS only sends one when somebody has paid. */
const Payment = Schema.Struct({ id_order: Schema.String });
/** The documentation has the fields at the top. Others who use mIPS found them in `data`. */
const Opened = Schema.Union([Payment, Schema.Struct({ data: Payment })]);

const longest = 16 * 1024;

/** The documentation says that the body is JSON, and its example is a form. */
function encryptedPart(body: string) {
  if (body.length > longest) return null;
  if (body.trimStart().startsWith("{"))
    return Option.getOrNull(decodeMessage(body))?.crypted_callback ?? null;
  // A form writes a space as "+". The text is base64, which has "+" and no spaces.
  const part = new URLSearchParams(body).get("crypted_callback")?.replaceAll(" ", "+");
  return part || null;
}

/** Nothing is signed. Only mIPS can open its messages, so what it opens came from there. */
export const readNotice = Effect.fnUntraced(function* (
  api: MipsApi,
  settings: MipsSettings,
  body: string,
): Effect.fn.Return<Notice | null, NoticeForged | ProviderUnclear> {
  const encrypted = encryptedPart(body);
  if (encrypted === null)
    return yield* new NoticeForged({ message: "There is no message of mIPS in it." });
  const opened = yield* api(
    "decrypt_imn_data",
    {
      salt: Redacted.value(settings.MIPS_SALT),
      cipher_key: Redacted.value(settings.MIPS_CIPHER_KEY),
      received_crypted_data: encrypted,
    },
    Opened,
  ).pipe(
    Effect.catchTag("MipsDeclined", ({ message }) => Effect.fail(new NoticeForged({ message }))),
  );
  const { id_order: reference } = "data" in opened ? opened.data : opened;
  const id = checkoutOf(reference);
  return id === null ? null : { about: "checkout", id };
});
