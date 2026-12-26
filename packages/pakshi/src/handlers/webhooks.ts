import { handlerName, type Json } from "@repo/definition/wire";
import type { Fields, JsonObject, ValueObject } from "@repo/module/site";

import type { Ask } from "../calling/calls.ts";
import { readSecret } from "../calling/secrets.ts";
import { now } from "../time.ts";
import { tellFailure, type Work } from "../worker/log.ts";
import { isSigned, type OwnSignature, type SignedAs, standardHeader } from "./signatures.ts";

type Awaitable<T> = T | Promise<T>;

/** Where a sender writes its own name for a message. The dots of a field lead into the JSON. */
export type MessageName = { readonly header: string } | { readonly field: string };
export interface WrittenWebhook {
  readonly signedWith: { readonly secret: string; readonly as: SignedAs };
  readonly input?: Fields;
  readonly once?: MessageName;
  readonly run: (message: {
    readonly input: ValueObject;
    readonly body: Json;
    readonly headers: Headers;
    readonly eventId: string;
  }) => Awaitable<void>;
}
/** The senders that Pakshi knows name each message themselves. */
export type NamesItself = Exclude<SignedAs, OwnSignature>;

const folder = "/pakshi/hooks/";
export const addressOfWebhook = (name: string) => folder + name;
/** The name of a webhook in an address, or `null` for another address. */
export const webhookAt = (pathname: string) =>
  pathname.startsWith(folder) ? pathname.slice(folder.length) : null;

/** What other services send is a few kilobytes. */
const mostBytes = 256 * 1024;

async function readText(request: Request) {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    size += part.byteLength;
    if (size > mostBytes) return null;
    parts.push(part);
  }
  return new Blob(parts).text();
}

function readBody(text: string): Json {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** What Cloudflare adds says who sent it, and the others can have a password in them. */
const notKept =
  /^(?:cf-|x-forwarded-|x-real-ip$|true-client-ip$|cdn-loop$|cookie$|authorization$)/u;
const keptOf = (headers: Headers) =>
  Object.fromEntries([...headers].filter(([name]) => !notKept.test(name)));

/** The sender's own name for a message, by which one that comes again is known. */
function nameOf({ signedWith: { as }, once }: WrittenWebhook, headers: Headers, body: Json) {
  if (as === "standard" && !once) return standardHeader(headers, "id") || null;
  const place = once ?? (as === "github" ? { header: "X-GitHub-Delivery" } : { field: "id" });
  if ("header" in place) return headers.get(place.header) || null;
  let found: Json | undefined = body;
  for (const name of place.field.split("."))
    found = isObject(found) && Object.hasOwn(found, name) ? found[name] : undefined;
  return typeof found === "string" || typeof found === "number" ? String(found) || null : null;
}
const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const answer = (status: number, text: string | null = null) =>
  new Response(text, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Takes a message of another service, for one of the site's webhooks. A forged one ends here. The
 * Runtime saves the others and says so before the handler runs, because a sender doesn't wait long.
 */
export async function receive(
  webhooks: ReadonlyMap<string, WrittenWebhook>,
  name: string,
  request: Request,
  { ask, work }: { readonly ask: Ask; readonly work: Work },
) {
  const webhook = webhooks.get(name);
  if (!webhook) return answer(404, "There is no such webhook.");
  const handler = handlerName("webhook", name);
  if (request.method !== "POST") return answer(405, "Send it with POST.");
  const text = await readText(request);
  if (text === null) return answer(413, "This is more than 256 KB.");
  const { headers } = request;
  const { as, secret } = webhook.signedWith;
  if (!(await isSigned(as, readSecret(secret), { headers, text }, now()))) {
    const forged = new Error(`Its signature doesn't fit the secret ${secret}, or it is too old.`);
    tellFailure(
      "A webhook got a message that isn't from its sender",
      work,
      { handler },
      forged,
      "warn",
    );
    return answer(400, "Wrong signature");
  }
  const body = readBody(text);
  const kept = keptOf(headers);
  const id = nameOf(webhook, headers, body);
  if (id === null) {
    const nameless = new Error("Look at once of this webhook.");
    tellFailure("A webhook got a message without a name", work, { handler }, nameless);
    return answer(400, "This message has no ID.");
  }
  try {
    await ask("webhooks.received", { webhook: name, id, body, headers: kept });
  } catch (error) {
    // Such as while the records are being restored. The sender comes again.
    tellFailure("A webhook couldn't save a message", work, { handler }, error);
    return new Response(null, { status: 503, headers: { "Retry-After": "60" } });
  }
  return answer(204);
}
