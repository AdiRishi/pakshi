import type { Json } from "@repo/definition/wire";
import type { ValueObject } from "@repo/module/site";

import { currentContext } from "../calling/context.ts";
import { readSecret } from "../calling/secrets.ts";
import { decode } from "../data/decode.ts";
import type { Scope } from "../scope.ts";
import { now } from "../time.ts";
import { eventForOwner } from "./events.ts";
import type { HandlerRegistry } from "./registry.ts";
import { sign } from "./signatures.ts";

/** A message as the Runtime hands it over. */
interface Outgoing {
  readonly id: string;
  /** `null` for what the site's code has written itself. */
  readonly event: string | null;
  readonly at: number;
  readonly data: Json;
  readonly address: string;
}

/** A receiver that says nothing for so long, in milliseconds, is asked again later. */
const patience = 20_000;
/** Enough of an answer to see what is wrong. */
const mostShown = 300;

async function beginningOf({ body }: Response) {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const part of body ?? []) {
    parts.push(part);
    size += part.byteLength;
    if (size > mostShown) break;
  }
  return (await new Blob(parts).text()).slice(0, mostShown);
}

/** `Retry-After` has seconds or a date. */
function secondsUntil(after: string | null) {
  if (after === null) return null;
  const seconds = /^\d+$/u.test(after)
    ? Number(after)
    : (Date.parse(after) - now().getTime()) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}

/** What a receiver gets: the event as a handler of the site hears it. */
function bodyOf(scope: Scope, { event, at, data }: Outgoing) {
  if (event === null) return data;
  // SAFETY: An event is an object.
  const values = decode(data) as ValueObject;
  const isOwn = event in (scope.definition.events ?? {});
  return {
    type: event,
    timestamp: new Date(at).toISOString(),
    data: isOwn ? values : eventForOwner(scope, values),
  };
}

/**
 * Signs and sends one message, where the secret is. The Runtime decides from the outcome whether and
 * when it comes again. No answer is followed to another address, because it could lead anywhere.
 */
async function send(
  scope: Scope,
  registry: HandlerRegistry,
  name: string,
  secrets: readonly string[],
  outgoing: Outgoing,
) {
  const { id, address } = outgoing;
  const body = bodyOf(scope, outgoing);
  const text = JSON.stringify(body);
  if (!currentContext().work.isOnline) {
    registry.tellUnsent({ to: name, body: JSON.parse(text) });
    return { status: 200, answer: "", problem: null, after: null };
  }
  try {
    // One signature for each secret, so that a receiver can change to the new one when it likes.
    const time = now();
    const signed = await Promise.all(
      secrets.map((secret) => sign("standard", readSecret(secret), { id, text }, time)),
    );
    const signature = signed.map((headers) => headers["webhook-signature"]).join(" ");
    const response = await fetch(address, {
      method: "POST",
      body: text,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Pakshi",
        ...signed[0],
        "webhook-signature": signature,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(patience),
    });
    return {
      status: response.status,
      answer: await beginningOf(response),
      problem: null,
      after: secondsUntil(response.headers.get("Retry-After")),
    };
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    return { status: null, answer: "", problem, after: null };
  }
}

export interface Unsent {
  readonly to: string;
  readonly body: Json;
}
/** On a developer's computer, where nothing is sent. */
export const printUnsent = ({ to, body }: Unsent) =>
  console.info(
    `[pakshi] "${to}" would get this. Nothing is sent from this computer.\n${JSON.stringify(body, null, 2)}`,
  );

/** Lets the Runtime send what waits for the services in `webhooks` of the definition. */
export function addWebhooks(
  scope: Scope,
  registry: HandlerRegistry,
  webhooks: { readonly [name: string]: { readonly secret: string | readonly string[] } },
) {
  for (const [name, { secret }] of Object.entries(webhooks)) {
    const secrets = [secret].flat();
    const missing = secrets.filter((one) => !scope.definition.secrets.includes(one));
    if (missing.length)
      throw new Error(
        `webhooks.${name} is signed with ${missing.join(" and ")}, which isn't in secrets of defineSite.`,
      );
    registry.add("provider", `webhooks.${name}`, null, (outgoing) =>
      // SAFETY: Only the Runtime asks for this, with a message that it keeps.
      send(scope, registry, name, secrets, outgoing as ValueObject & Outgoing),
    );
  }
}

/** `site.system.webhooks`. */
export const webhooksClient = ({ definition, ask }: Scope) =>
  Object.fromEntries(
    Object.keys(definition.webhooks ?? {}).map((name) => [
      name,
      {
        async send(body: Json, { once }: { readonly once?: string } = {}) {
          await ask("webhooks.send", { webhook: name, body, once: once ?? null });
        },
      },
    ]),
  );
