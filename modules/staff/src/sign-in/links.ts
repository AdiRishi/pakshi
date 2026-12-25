import { staffRefusal, Studio } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

const minute = 60_000;
export const invitationLasts = 7 * 24 * 60 * minute;
/** Somebody who asked for it is waiting for the email. */
export const emailedPasswordLinkLasts = 60 * minute;
/** An owner passes it on by hand, and the colleague may read it later. */
export const copiedPasswordLinkLasts = 24 * 60 * minute;

/**
 * The secret comes after `#`, which a browser sends to no server. So it isn't in any log or
 * `Referer` header, and the page still has it after a reload.
 */
export const linkTo = (page: "invitation" | "new-password", token: string) =>
  Effect.map(Studio, (studio) => studio.linkTo(`/${page}#${token}`));

export const linkIsOver = () =>
  staffRefusal("not_found", {
    en: "This link doesn't work any more. Ask for a new one.",
    fr: "Ce lien ne marche plus. Demandez-en un autre.",
  });
