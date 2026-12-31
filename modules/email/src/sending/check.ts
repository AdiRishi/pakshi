import { isEmailAddress } from "@repo/definition/values";
import type { Json } from "@repo/definition/wire";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { cut } from "../cut.ts";
import type { NewEmail } from "../email.ts";
import { plain } from "../writing/addresses.ts";
import type { Letter } from "../writing/compose.tsx";

/** Gmail cuts off what comes after 102 KB. */
const mostBytes = 100_000;
export const fitsEmail = (value: Json) =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength <= mostBytes;
/** Mail programs show less than this. Nobody gets no email because a visitor wrote a long name. */
const mostSubject = 200;
export const subjectOf = (subject: string) =>
  cut(subject.replaceAll(/[\s\p{Cc}]+/gu, " ").trim(), mostSubject);
/** Cloudflare Email Service takes headers of 2048 bytes. */
const mostAddress = 2000;

const refused = (field: string, message: string) =>
  new Refusal({ code: "invalid", message, fields: [field] });
const notAnAddress = (field: "to" | "replyTo") =>
  refused(field, `${field} isn't an email address. Write one such as "asha@example.com".`);

type Asked = Pick<NewEmail, "replyTo" | "unsubscribe"> & Letter;

/** Refuses an email that could never arrive, while somebody can still correct it. */
export const checkLetter = Effect.fnUntraced(function* (
  email: Asked,
  bodyField: "text" | "parts" = "text",
) {
  const { parts, language, look } = email;
  const replyTo = email.replyTo?.trim() ?? null;
  // A visitor's name in a subject can bring a line break, which would end the header.
  const subject = subjectOf(email.subject);
  if (replyTo !== null && !isEmailAddress(replyTo)) return yield* notAnAddress("replyTo");
  const unsubscribe =
    email.unsubscribe === undefined ? null : (URL.parse(email.unsubscribe)?.href ?? "");
  // `http:` is for a site on somebody's computer, where no email leaves.
  if (unsubscribe !== null && (!/^https?:/u.test(unsubscribe) || unsubscribe.length > mostAddress))
    return yield* refused(
      "unsubscribe",
      'unsubscribe needs a whole address, as in site.url("/letters/stop") or a private link\'s url.',
    );
  if (!subject) return yield* refused("subject", "An email needs a subject.");
  if (parts.every((part) => "text" in part && !plain(part.text).trim()))
    return yield* refused(bodyField, "An email needs a text.");
  if (!fitsEmail(parts)) return yield* refused(bodyField, "This text is too long for an email.");
  return { replyTo, unsubscribe, subject, parts, language, look };
});

export const checkEmail = Effect.fnUntraced(function* (email: Asked & { readonly to: string }) {
  const to = email.to.trim();
  if (!isEmailAddress(to)) return yield* notAnAddress("to");
  return { to, ...(yield* checkLetter(email)) };
});
export type CheckedEmail = Effect.Success<ReturnType<typeof checkEmail>>;
