import { Call, defineEmail, type EmailContent, Site } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { codeMinutes, showCode } from "./sign-in/digits.ts";
import { forVisitors } from "./texts/index.ts";
import { forStaff } from "./texts/staff/index.ts";

/** For the examples. */
const nameOfSite = Effect.map(Call, ({ release }) => release.definition.name);
const siteLabel = forStaff.said("value.site");

export const codeEmail = defineEmail({
  id: "accounts.code",
  title: forStaff.said("email.code"),
  when: forStaff.said("email.codeWhen"),
  isAboutSafety: true,
  says: forVisitors,
  texts: { subject: "mail.code", heading: "mail.codeHeading", opening: "mail.codeText" },
  labels: {
    code: forStaff.said("value.code"),
    site: siteLabel,
    count: forStaff.said("value.minutes"),
  },
  write: ({ site, code }: { readonly site: string; readonly code: string }, reader) => {
    const shown = showCode(code);
    return {
      values: { site, code: shown, count: codeMinutes },
      parts: [{ code: shown }, { small: forVisitors.in(reader)("mail.codeCare", { site }) }],
    };
  },
  example: Effect.map(nameOfSite, (site) => ({ site, code: "16135824" })),
});

/** For somebody without an account, on a site where only people who were invited have one. */
export const strangerEmail = defineEmail({
  id: "accounts.stranger",
  title: forStaff.said("email.stranger"),
  when: forStaff.said("email.strangerWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.stranger",
    heading: "mail.strangerHeading",
    opening: "mail.strangerText",
  },
  labels: { site: siteLabel },
  write: ({ site }: { readonly site: string }, reader) => ({
    values: { site },
    parts: [{ small: forVisitors.in(reader)("mail.strangerCare") }],
  }),
  example: Effect.map(nameOfSite, (site) => ({ site })),
});

/** For the address that somebody wants for their account. */
export const newAddressEmail = defineEmail({
  id: "accounts.new_address",
  title: forStaff.said("email.newAddress"),
  when: forStaff.said("email.newAddressWhen"),
  isAboutSafety: true,
  says: forVisitors,
  texts: {
    subject: "mail.newAddress",
    heading: "mail.codeHeading",
    opening: "mail.newAddressText",
  },
  labels: {
    code: forStaff.said("value.code"),
    site: siteLabel,
    count: forStaff.said("value.minutes"),
  },
  write: ({ site, code }: { readonly site: string; readonly code: string }, reader) => {
    const shown = showCode(code);
    return {
      values: { site, code: shown, count: codeMinutes },
      parts: [{ code: shown }, { small: forVisitors.in(reader)("mail.newAddressCare", { site }) }],
    };
  },
  example: Effect.map(nameOfSite, (site) => ({ site, code: "16135824" })),
});

/** For the old address. It doesn't name the new one, because somebody else can read this mailbox. */
export const replacedAddressEmail = defineEmail({
  id: "accounts.address_replaced",
  title: forStaff.said("email.replaced"),
  when: forStaff.said("email.replacedWhen"),
  isAboutSafety: true,
  says: forVisitors,
  texts: {
    subject: "mail.replaced",
    heading: "mail.replacedHeading",
    opening: "mail.replacedText",
  },
  labels: { site: siteLabel },
  write: ({ site }: { readonly site: string }, reader) => ({
    values: { site },
    parts: [{ text: forVisitors.in(reader)("mail.replacedCare", { site }) }],
  }),
  example: Effect.map(nameOfSite, (site) => ({ site })),
});

/** Whoever has somebody's phone or mailbox for a minute could add one for themselves. */
export const passkeyEmail = defineEmail({
  id: "accounts.passkey",
  title: forStaff.said("email.passkey"),
  when: forStaff.said("email.passkeyWhen"),
  isAboutSafety: true,
  says: forVisitors,
  texts: {
    subject: "mail.passkey",
    heading: "mail.passkeyHeading",
    opening: "mail.passkeyText",
  },
  labels: { site: siteLabel },
  write: ({ site }: { readonly site: string }, reader) => ({
    values: { site },
    parts: [{ text: forVisitors.in(reader)("mail.passkeyCare") }],
  }),
  example: Effect.map(nameOfSite, (site) => ({ site })),
});

interface ReplacedByStaff {
  readonly site: string;
  readonly on: { readonly day: number; readonly timeZone: string };
}
/** The same when staff did it. The person has to learn that, because they may not have asked for it. */
export const replacedByStaffEmail = defineEmail({
  id: "accounts.address_replaced_by_staff",
  title: forStaff.said("email.replacedByStaff"),
  when: forStaff.said("email.replacedByStaffWhen"),
  isAboutSafety: true,
  says: forVisitors,
  texts: {
    subject: "mail.replaced",
    heading: "mail.replacedHeading",
    opening: "mail.replacedByStaff",
  },
  labels: { site: siteLabel, day: forStaff.said("value.day") },
  write: ({ site, on }: ReplacedByStaff, reader) => ({
    values: { site, day: on },
    parts: [{ text: forVisitors.in(reader)("mail.replacedByStaffCare") }],
  }),
  example: Effect.gen(function* () {
    const { timeZone } = (yield* Call).release.definition;
    return { site: yield* nameOfSite, on: { day: yield* Clock.currentTimeMillis, timeZone } };
  }),
});

/** For the address that staff have given somebody. */
export const givenAddressEmail = defineEmail({
  id: "accounts.address_given",
  title: forStaff.said("email.given"),
  when: forStaff.said("email.givenWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.given",
    heading: "mail.givenHeading",
    opening: "mail.givenText",
    button: "mail.signIn",
  },
  labels: { site: siteLabel },
  write: ({ site, link }: { readonly site: string; readonly link: string }, reader) => ({
    values: { site },
    url: link,
    parts: [{ small: forVisitors.in(reader)("mail.invitedCare") }],
  }),
  example: Effect.gen(function* () {
    return { site: yield* nameOfSite, link: (yield* Site).address };
  }),
});

interface Invitation {
  readonly site: string;
  /** Who invites, or the name of the site. */
  readonly from: string;
  readonly to: string;
  readonly link: string;
  readonly withCode: boolean;
  /** What the site's code says in this one. */
  readonly instead?: EmailContent["instead"];
}

export const invitationEmail = defineEmail({
  id: "accounts.invited",
  title: forStaff.said("email.invited"),
  when: forStaff.said("email.invitedWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.invited",
    heading: "mail.invitedHeading",
    opening: "mail.invitedText",
    button: "mail.signIn",
  },
  labels: { site: siteLabel, from: forStaff.said("value.from") },
  write: ({ site, from, to: email, link, withCode, instead = {} }: Invitation, reader) => {
    const say = forVisitors.in(reader);
    const how = say(withCode ? "mail.byCode" : "mail.byGoogle", { email });
    return {
      values: { site, from },
      instead,
      url: link,
      parts: [{ text: how }, { small: say("mail.invitedCare") }],
    };
  },
  example: Effect.gen(function* () {
    return {
      site: yield* nameOfSite,
      from: "Mira Lal",
      to: "asha@home.example",
      link: (yield* Site).address,
      withCode: true,
    };
  }),
});
