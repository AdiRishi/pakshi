import * as Schema from "effect/Schema";

const encoder = new TextEncoder();
const isSigned = Schema.is(Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}\./u)));

export interface RecordEnvironment {
  readonly origin: string;
  readonly secret: string;
}

export function recordTokens({ origin, secret }: RecordEnvironment) {
  const key = crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

  function message(scope: readonly string[], value: string) {
    return encoder.encode(JSON.stringify(["pakshi.records.v1", origin, scope, value]));
  }

  return {
    async sign(scope: readonly string[], value: string) {
      const mac = await crypto.subtle.sign("HMAC", await key, message(scope, value));
      return new Uint8Array(mac).toHex() + "." + value;
    },
    async read(scope: readonly string[], token: string) {
      if (!isSigned(token)) return null;
      const mac = Uint8Array.fromHex(token.slice(0, 64));
      const value = token.slice(65);
      const valid = await crypto.subtle.verify("HMAC", await key, mac, message(scope, value));
      return valid ? value : null;
    },
  };
}
