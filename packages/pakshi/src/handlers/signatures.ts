/** How another service signs what it sends. */
export type SignedAs = "standard" | "stripe" | "github" | OwnSignature;
export interface OwnSignature {
  /** Such as "X-Shopify-Hmac-Sha256". */
  readonly header: string;
  readonly hmac: "sha256" | "sha1";
  /** What stands before the signature in that header, such as "sha256=". */
  readonly prefix?: string;
}

/** A message as it came. Its bytes are signed, and not what somebody reads in them. */
interface Message {
  readonly headers: Headers;
  readonly bytes: Uint8Array<ArrayBuffer>;
}
/** What a message says about itself. Nothing of it is true before `isSigned` has said so. */
interface Claim {
  readonly signatures: readonly string[];
  /** What is signed before the body. */
  readonly before: string;
  /** When, in seconds since 1970. `null` if the sender doesn't sign that. */
  readonly at: number | null;
  readonly hash: "SHA-256" | "SHA-1";
}

/** Somebody who has seen a message can't send it again later. The standard asks for this many seconds. */
const mostApart = 5 * 60;

/**
 * A sender has two while it changes its secret, one for each. Whoever sends more wants this Worker to
 * compute, so nobody looks at the others.
 */
const mostSignatures = 5;

/** Svix, which sends for many others, has its own name in front. */
export const standardHeader = (headers: Headers, name: string) =>
  headers.get(`webhook-${name}`) ?? headers.get(`svix-${name}`) ?? "";

function claimOf(as: SignedAs, { headers }: Message): Claim {
  if (as === "standard") {
    const at = standardHeader(headers, "timestamp");
    return {
      signatures: standardHeader(headers, "signature")
        .split(" ")
        .flatMap((one) => (one.startsWith("v1,") ? [one.slice(3)] : [])),
      before: `${standardHeader(headers, "id")}.${at}.`,
      at: Number(at),
      hash: "SHA-256",
    };
  }
  if (as === "stripe") {
    const parts = (headers.get("Stripe-Signature") ?? "").split(",");
    const valuesOf = (name: string) =>
      parts.flatMap((part) => (part.startsWith(`${name}=`) ? [part.slice(name.length + 1)] : []));
    const [at = ""] = valuesOf("t");
    return { signatures: valuesOf("v1"), before: `${at}.`, at: Number(at), hash: "SHA-256" };
  }
  const {
    header,
    hmac,
    prefix = "",
  }: OwnSignature = as === "github"
    ? { header: "X-Hub-Signature-256", hmac: "sha256", prefix: "sha256=" }
    : as;
  const given = headers.get(header) ?? "";
  return {
    signatures: given.startsWith(prefix) ? [given.slice(prefix.length)] : [],
    before: "",
    at: null,
    hash: hmac === "sha1" ? "SHA-1" : "SHA-256",
  };
}

const encoder = new TextEncoder();
const isHex = /^(?:[0-9a-f]{2})+$/iu;

/** Some write a signature in hexadecimal digits, and others in Base64. */
function bytesOf(text: string) {
  if (isHex.test(text)) return Uint8Array.fromHex(text);
  try {
    return Uint8Array.fromBase64(text);
  } catch {
    return null;
  }
}

const standardPrefix = "whsec_";
/** A secret is one key, whatever is in it. The standard writes it in Base64. */
const keyOf = (as: SignedAs, secret: string) =>
  as === "standard" && secret.startsWith(standardPrefix)
    ? Uint8Array.fromBase64(secret.slice(standardPrefix.length))
    : encoder.encode(secret);

/** Whether somebody with one of these secrets sent exactly this, a moment ago. */
export async function isSigned(
  as: SignedAs,
  secrets: readonly string[],
  message: Message,
  now: Date,
) {
  const { signatures, before, at, hash } = claimOf(as, message);
  if (at !== null && !(Math.abs(now.getTime() / 1000 - at) <= mostApart)) return false;
  const data = await new Blob([before, message.bytes]).arrayBuffer();
  for (const secret of secrets) {
    const usage = { name: "HMAC", hash };
    const key = await crypto.subtle.importKey("raw", keyOf(as, secret), usage, false, ["verify"]);
    for (const signature of signatures.slice(0, mostSignatures)) {
      const given = bytesOf(signature);
      // It compares in the same time for each wrong one.
      if (given && (await crypto.subtle.verify("HMAC", key, given, data))) return true;
    }
  }
  return false;
}

/** The headers with which a sender signs a message, for a test. */
export async function sign(
  as: SignedAs,
  secret: string,
  { id, text }: { readonly id: string; readonly text: string },
  now: Date,
): Promise<{ readonly [name: string]: string }> {
  const at = String(Math.floor(now.getTime() / 1000));
  const hash = typeof as === "object" && as.hmac === "sha1" ? "SHA-1" : "SHA-256";
  const key = await crypto.subtle.importKey(
    "raw",
    keyOf(as, secret),
    { name: "HMAC", hash },
    false,
    ["sign"],
  );
  const made = async (signed: string) =>
    new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(signed)));
  switch (as) {
    case "standard":
      return {
        "webhook-id": id,
        "webhook-timestamp": at,
        "webhook-signature": `v1,${(await made(`${id}.${at}.${text}`)).toBase64()}`,
      };
    case "stripe":
      return { "Stripe-Signature": `t=${at},v1=${(await made(`${at}.${text}`)).toHex()}` };
    case "github":
      return {
        "X-GitHub-Delivery": id,
        "X-Hub-Signature-256": `sha256=${(await made(text)).toHex()}`,
      };
    default:
      return { [as.header]: (as.prefix ?? "") + (await made(text)).toHex() };
  }
}
