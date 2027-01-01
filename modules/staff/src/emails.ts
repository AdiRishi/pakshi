import { Call, defineEmail, Studio } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "./texts/staff/index.ts";

const site = { site: forStaff.said("value.site") };
const nameOfSite = Effect.map(Call, ({ release }) => release.definition.name);
const somePage = Effect.map(Studio, ({ linkTo }) => linkTo("/"));

/** For whoever's codes somebody guesses. */
export const guessedEmail = defineEmail({
  id: "staff.guessed",
  to: "staff",
  title: forStaff.said("email.guessed"),
  when: forStaff.said("email.guessedWhen"),
  says: forStaff,
  texts: { subject: "mail.guessed", heading: "mail.guessedHeading", opening: "mail.guessedText" },
  labels: { ...site, minutes: forStaff.said("value.minutes") },
  write: (about: { readonly site: string; readonly minutes: number }, reader) => ({
    values: about,
    parts: [{ text: forStaff.in(reader)("mail.guessedDo", { minutes: about.minutes }) }],
  }),
  example: Effect.map(nameOfSite, (site) => ({ site, minutes: 15 })),
});

export const passwordEmail = defineEmail({
  id: "staff.password",
  to: "staff",
  title: forStaff.said("email.password"),
  when: forStaff.said("email.passwordWhen"),
  says: forStaff,
  texts: {
    subject: "mail.password",
    heading: "mail.passwordHeading",
    opening: "mail.passwordText",
    button: "mail.choose",
  },
  labels: site,
  write: ({ site, link }: { readonly site: string; readonly link: string }, reader) => ({
    values: { site },
    url: link,
    parts: [{ small: forStaff.in(reader)("mail.passwordCare") }],
  }),
  example: Effect.all({ site: nameOfSite, link: somePage }),
});

export const passwordResetEmail = defineEmail({
  id: "staff.password_reset",
  to: "staff",
  title: forStaff.said("email.passwordReset"),
  when: forStaff.said("email.passwordResetWhen"),
  says: forStaff,
  texts: {
    subject: "mail.passwordReset",
    heading: "mail.passwordResetHeading",
    opening: "mail.passwordResetText",
  },
  labels: site,
  write: (about: { readonly site: string }) => ({ values: about, parts: [] }),
  example: Effect.map(nameOfSite, (site) => ({ site })),
});

interface Invitation {
  /** Of whoever invites. */
  readonly name: string;
  readonly site: string;
  readonly link: string;
}

export const colleagueEmail = defineEmail({
  id: "staff.invited",
  to: "staff",
  title: forStaff.said("email.invited"),
  when: forStaff.said("email.invitedWhen"),
  says: forStaff,
  texts: {
    subject: "mail.invited",
    heading: "mail.invited",
    opening: "mail.invitedText",
    button: "mail.choose",
  },
  labels: { ...site, name: forStaff.said("value.name") },
  write: ({ name, site, link }: Invitation, reader) => ({
    values: { name, site },
    url: link,
    parts: [{ small: forStaff.in(reader)("mail.invitedCare") }],
  }),
  example: Effect.all({ name: Effect.succeed("Mira Lal"), site: nameOfSite, link: somePage }),
});

export const ownerEmail = defineEmail({
  id: "staff.owner",
  to: "staff",
  title: forStaff.said("email.owner"),
  when: forStaff.said("email.ownerWhen"),
  says: forStaff,
  texts: {
    subject: "mail.owner",
    heading: "mail.owner",
    opening: "mail.ownerText",
    button: "mail.choose",
  },
  labels: site,
  write: ({ site, link }: { readonly site: string; readonly link: string }, reader) => ({
    values: { site },
    url: link,
    parts: [{ small: forStaff.in(reader)("mail.invitedCare") }],
  }),
  example: Effect.all({ site: nameOfSite, link: somePage }),
});

interface Recovery {
  readonly site: string;
  /** The address of whoever is to become an owner. */
  readonly email: string;
}
const recovery = { ...site, email: forStaff.said("value.successor") };
const someRecovery = Effect.map(nameOfSite, (site) => ({ site, email: "maya@example.com" }));

export const recoveryEmail = defineEmail({
  id: "staff.recovery",
  to: "staff",
  title: forStaff.said("email.recovery"),
  when: forStaff.said("email.recoveryWhen"),
  says: forStaff,
  texts: {
    subject: "mail.recovery",
    heading: "mail.recoveryHeading",
    opening: "mail.recoveryText",
    button: "mail.recoveryOpen",
  },
  labels: recovery,
  write: ({ site, email, link }: Recovery & { readonly link: string }, reader) => ({
    values: { site, email },
    url: link,
    parts: [{ text: forStaff.in(reader)("mail.recoveryDo") }],
  }),
  example: Effect.all({ recovery: someRecovery, link: somePage }).pipe(
    Effect.map(({ recovery, link }) => ({ ...recovery, link })),
  ),
});

export const recoveredEmail = defineEmail({
  id: "staff.recovered",
  to: "staff",
  title: forStaff.said("email.recovered"),
  when: forStaff.said("email.recoveredWhen"),
  says: forStaff,
  texts: {
    subject: "mail.recovered",
    heading: "mail.recoveredHeading",
    opening: "mail.recoveredText",
  },
  labels: recovery,
  write: ({ site, email }: Recovery) => ({ values: { site, email }, parts: [] }),
  example: someRecovery,
});

export const successorEmail = defineEmail({
  id: "staff.successor",
  to: "staff",
  title: forStaff.said("email.successor"),
  when: forStaff.said("email.successorWhen"),
  says: forStaff,
  texts: {
    subject: "mail.successor",
    heading: "mail.successor",
    opening: "mail.successorText",
    button: "mail.successorOpen",
  },
  labels: site,
  write: ({ site, link }: { readonly site: string; readonly link: string }, reader) => ({
    values: { site },
    url: link,
    parts: [{ small: forStaff.in(reader)("mail.successorCare") }],
  }),
  example: Effect.all({ site: nameOfSite, link: somePage }),
});
