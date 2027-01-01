import { handlerName, type Json } from "@repo/definition/wire";
import { authorError, type Fields, type ValueObject } from "@repo/module/site";

import { readSecret } from "../calling/secrets.ts";
import { isObject } from "../data/decode.ts";
import { fieldDefinitions } from "../definition/collection-definitions.ts";
import { readInput } from "../page/read-input.ts";
import { isRefusal } from "../refusal.ts";
import type { Scope } from "../scope.ts";
import { now } from "../time.ts";
import { leadsOn } from "../worker/leads-on.ts";
import { tellFailure, type Work } from "../worker/log.ts";
import { isSigned, type OwnSignature, type SignedAs, standardHeader } from "./signatures.ts";
import { pick, readBody } from "./webhook-body.ts";

type Awaitable<T> = T | Promise<T>;

/** Where a sender writes its own name for a message. The dots of a field lead into the JSON. */
export type MessageName = { readonly header: string } | { readonly field: string };
export interface WrittenWebhook {
  readonly signedWith: { readonly secret: string | readonly string[]; readonly as: SignedAs };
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

/** The database keeps it until the handler has worked, and a row there can have two megabytes. */
const mostBytes = 1024 * 1024;

/** `null` if there are more. */
async function readBytes(request: Request) {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    size += part.byteLength;
    if (size > mostBytes) return null;
    parts.push(part);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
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

const answer = (status: number, text: string | null = null, headers = {}) =>
  new Response(text, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** What `run` gets as its `input`, or a refusal that says what is wrong. */
export async function readFields(
  scope: Scope,
  { input = {} }: Pick<WrittenWebhook, "input">,
  body: Json,
) {
  const fields = fieldDefinitions(input);
  // SAFETY: JSON is a value, and `readInput` checks it by the fields.
  const given = (isObject(body) ? pick(fields, body) : {}) as ValueObject;
  return readInput({ site: scope }, fields, given, { source: "canonical" });
}

/** `null` if `run` can have it. */
async function problemWith(scope: Scope, webhook: WrittenWebhook, body: Json) {
  try {
    await readFields(scope, webhook, body);
    return null;
  } catch (error) {
    if (isRefusal(error)) return error.message;
    throw error;
  }
}

/**
 * Takes a message of another service, for one of the site's webhooks. A forged one ends here. The
 * Runtime saves the others and says so before the handler runs, because a sender doesn't wait long.
 */
export async function receive(
  webhooks: ReadonlyMap<string, WrittenWebhook>,
  name: string,
  request: Request,
  { scope, work }: { readonly scope: Scope; readonly work: Work },
) {
  const webhook = webhooks.get(name);
  if (!webhook) return answer(404, "There is no such webhook.");
  if (request.method !== "POST") return answer(405, "Send it with POST.");
  const handler = handlerName("webhook", name);
  const refuse = (status: number, what: string, why: string) => {
    tellFailure(what, work, { handler }, authorError(why), "warn");
    return answer(status, why);
  };
  const bytes = await readBytes(request);
  if (bytes === null)
    return refuse(413, "A webhook got a message that is too large", "This is more than 1 MB.");
  const { headers } = request;
  const { as, secret } = webhook.signedWith;
  const names = typeof secret === "string" ? [secret] : secret;
  if (!(await isSigned(as, names.map(readSecret), { headers, bytes }, now())))
    return refuse(
      400,
      "A webhook got a message that isn't from its sender",
      "Its signature doesn't fit the secret, or it is more than five minutes old.",
    );
  const body = readBody(bytes, headers);
  const id = nameOf(webhook, headers, body);
  if (id === null)
    return refuse(
      400,
      "A webhook got a message without a name",
      "The message has no ID where `once` of this webhook looks for it.",
    );
  const message = { webhook: name, id, body, headers: keptOf(headers) };
  try {
    const wrong = await problemWith(scope, webhook, body);
    await scope.ask("webhooks.received", { ...message, wrong });
    return wrong === null ? answer(204) : answer(422, wrong);
  } catch (error) {
    // While the records are being restored, the site is closed, and that is no failure.
    if (!leadsOn(error)) tellFailure("A webhook couldn't save a message", work, { handler }, error);
    // The sender comes again.
    return answer(503, null, { "Retry-After": "60" });
  }
}
