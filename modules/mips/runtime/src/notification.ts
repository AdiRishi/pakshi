import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ crypted_callback: Schema.NonEmptyString })),
);

export function ciphertext(body: string) {
  if (new TextEncoder().encode(body).byteLength > 16 * 1024) return null;
  if (body.trimStart().startsWith("{")) return Option.getOrNull(decode(body))?.crypted_callback;
  const values = new URLSearchParams(body).getAll("crypted_callback");
  // Some form senders leave base64 "+" unescaped. Form decoding turns it into a space.
  return values.length === 1 ? values[0]?.replaceAll(" ", "+") : null;
}
