/**
 * What an authenticator app shows for an `otpauth://` address (RFC 6238), or what it shows a number of
 * half minutes later.
 */
export async function codeFrom(address: string, later = 0) {
  const secret = new URL(address).searchParams.get("secret") ?? "";
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = secret.split("").map((sign) => alphabet.indexOf(sign).toString(2).padStart(5, "0"));
  const bytes = bits.join("").match(/[01]{8}/gu) ?? [];
  const key = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(bytes, (byte) => Number.parseInt(byte, 2)),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(Date.now() / 30_000) + later));
  const mac = new DataView(await crypto.subtle.sign("HMAC", key, counter));
  const number = mac.getUint32(mac.getUint8(19) & 15) & 0x7f_ff_ff_ff;
  return String(number % 1_000_000).padStart(6, "0");
}
