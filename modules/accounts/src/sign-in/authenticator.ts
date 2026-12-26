import type { UsedPasskey } from "./better-auth.ts";

/** What a browser gives back once it has made a passkey, as far as anybody reads it here. */
export interface NewCredential extends Omit<UsedPasskey, "response"> {
  readonly response: {
    readonly clientDataJSON: string;
    readonly authenticatorData: string;
    readonly transports?: readonly string[];
  };
}

const text = (word: string) => [0x60 | word.length, ...new TextEncoder().encode(word)];

/** `{ fmt: "none", attStmt: {}, authData }` in CBOR. The data is a byte string with a 32-bit length. */
function withoutStatement(data: Uint8Array) {
  const length = [24, 16, 8, 0].map((shift) => (data.length >>> shift) & 0xff);
  const start = [
    0xa3,
    ...text("fmt"),
    ...text("none"),
    ...text("attStmt"),
    0xa0,
    ...text("authData"),
    0x5a,
    ...length,
  ];
  return Buffer.concat([Uint8Array.from(start), data]).toString("base64url");
}

/**
 * A browser can add a statement about who made the phone, and a certificate in it. We never ask for
 * one, but the library would check it, and load a list from an address that the certificate names. So it
 * gets the data of the authenticator in a statement of ours, whatever else came.
 */
export const forLibrary = ({ response, ...credential }: NewCredential) => ({
  ...credential,
  response: {
    clientDataJSON: response.clientDataJSON,
    attestationObject: withoutStatement(Buffer.from(response.authenticatorData, "base64url")),
    transports: [...(response.transports ?? [])],
  },
});
