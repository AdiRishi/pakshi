import { isOfShop } from "@repo/definition";
import { sha256 } from "@repo/definition/values";
import {
  type CallAnswer,
  type CallMessage,
  type Json,
  publicReadHeader,
  publicReadSeconds,
  rememberGuestHeader,
} from "@repo/definition/wire";

import type { Context } from "../calling/context.ts";
import { relativeDates } from "../data/encode.ts";

function isPublic({ site, onlyLooks, isOpened }: Context, message: CallMessage) {
  const { call, input, visitor } = message;
  // The app's own user isn't in the message.
  if (site.definition.accounts?.join === "app") return false;
  if (!isOpened || onlyLooks || !message.inQuery || message.extension !== null) return false;
  if (message.actor !== "visitor" || visitor?.session !== null || visitor.preview !== null)
    return false;
  if (call !== "data.get" && call !== "data.list" && call !== "data.count") return false;
  if (!input || typeof input !== "object" || !("collection" in input)) return false;
  if (typeof input.collection !== "string" || isOfShop(input.collection) || input.latest)
    return false;
  const collection = site.definition.collections[input.collection];
  if (collection?.made !== "single" && collection?.made !== "content") return false;
  if (call !== "data.count") {
    if (input.withPrivate !== false || !Array.isArray(input.include) || input.include.length)
      return false;
  }
  if (call === "data.get") return true;
  return (
    input.where &&
    Object.keys(input.where).every((name) => {
      const field = collection.fields[name];
      return field && !("private" in field && field.private);
    })
  );
}

/** Only the question and the deployment decide the answer. A guest ID and IP never enter the key. */
export async function publicRead(context: Context, message: CallMessage, requestHeaders: Headers) {
  const { version, origin } = context;
  if (!version || !origin || !isPublic(context, message)) return;
  const until = Date.now() + publicReadSeconds * 1000;
  const question = JSON.stringify([version, message.call, message.input], (_name, value: Json) =>
    value instanceof Object && relativeDates.has(value) ? { $now: true } : value,
  );
  const key = new Request(`${origin}/pakshi/reads/${await sha256(question)}`);
  const cache = await caches.open("pakshi-reads");
  const saved = await cache.match(key);
  if (saved && Number(saved.headers.get("Expires-At")) > Date.now()) {
    const answer: CallAnswer = await saved.json();
    if ("ok" in answer) return { answer };
  }

  requestHeaders.set(publicReadHeader, "1");
  return {
    async keep(headers: Headers, answer: CallAnswer) {
      if (!("ok" in answer) || Date.now() >= until) return;
      if (headers.has(rememberGuestHeader) || headers.has("Set-Cookie")) return;
      const response = Response.json(answer, {
        headers: {
          "Cache-Control": `public, max-age=${publicReadSeconds}`,
          "Expires-At": String(until),
        },
      });
      await cache.put(key, response);
    },
  };
}
