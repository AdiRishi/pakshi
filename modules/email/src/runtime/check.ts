import { Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { NewEmail } from "../email.ts";

const isAddress = (text: string) =>
  text.length <= 254 &&
  /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/u.test(text);

/** Cloudflare Queues takes 128 KB, and an email travels through it as a whole. */
const mostBytes = 100_000;
const mostSubject = 900;

const refused = (field: string, message: string) =>
  new Refusal({ code: "invalid", message, fields: [field] });

/** Refuses an email that could never arrive, while somebody can still correct it. */
export const checkEmail = Effect.fnUntraced(function* (email: NewEmail) {
  const to = email.to.trim();
  const replyTo = email.replyTo?.trim() ?? null;
  // A visitor's name in a subject can bring a line break, which would end the header.
  const subject = email.subject.replaceAll(/[\s\p{Cc}]+/gu, " ").trim();
  const text = email.text.trim();
  if (to !== "staff" && !isAddress(to)) return yield* refused("to", "This isn't an email address.");
  if (replyTo !== null && !isAddress(replyTo))
    return yield* refused("replyTo", "This isn't an email address.");
  if (!subject) return yield* refused("subject", "An email needs a subject.");
  if (subject.length > mostSubject)
    return yield* refused("subject", `A subject has at most ${mostSubject} characters.`);
  if (!text) return yield* refused("text", "An email needs a text.");
  if (new TextEncoder().encode(text).byteLength > mostBytes)
    return yield* refused("text", "This text is too long for an email.");
  return { to, replyTo, subject, text };
});
