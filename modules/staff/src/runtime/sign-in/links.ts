import { Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

const minute = 60_000;
export const invitationLasts = 7 * 24 * 60 * minute;
/** Somebody who asked for it is waiting for the email. */
export const emailedPasswordLinkLasts = 60 * minute;
/** An owner passes it on by hand, and the colleague may read it later. */
export const copiedPasswordLinkLasts = 24 * 60 * minute;

/** 256 bits, so nobody can guess one, and a plain hash of it can't be turned back. */
export const newToken = Effect.sync(() =>
  crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url", omitPadding: true }),
);

/** The database only has this, so reading the database opens nothing. */
export const hashToken = (token: string) =>
  Effect.promise(async () => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    return new Uint8Array(hash).toHex();
  });

/**
 * The secret comes after `#`, which a browser sends to no server. So it isn't in any log or
 * `Referer` header, and the page still has it after a reload.
 */
export const linkTo = (origin: string, page: "invitation" | "new-password", token: string) =>
  `${origin}/studio/${page}#${token}`;

export const linkIsOver = () =>
  new Refusal({
    code: "not_found",
    message: "This link doesn't work any more. Ask for a new one.",
  });
