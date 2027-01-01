// Copied from pakshi 0.0.0. Keep this line, because an update reads it.
import { action, field, query } from "pakshi";

import { site } from "../site";

/*
 * Return what each of these calls gives. Pakshi has checked the codes and the address in it, and an
 * address that a page passes on without that can lead to another website.
 */

/** What the page shows. Somebody who is signed in already goes on at once. */
export const openSignIn = query({
  input: { returnTo: field.text({ optional: true }) },
  run: ({ input }) => site.accounts.signIn.open(input),
});

export const sendCode = action({
  turnstile: "email",
  input: { email: field.text({ format: "email" }) },
  run: ({ input }) => site.accounts.signIn.send(input.email),
});

export const sendAgain = action({
  turnstile: "email",
  run: () => site.accounts.signIn.sendAgain(),
});

export const startOver = action(() => site.accounts.signIn.startOver());

export const checkCode = action({
  input: { code: field.text(), returnTo: field.text() },
  run: ({ input }) => site.accounts.signIn.check(input),
});

export const goToGoogle = action({
  input: { returnTo: field.text() },
  run: ({ input }) => site.accounts.signIn.google(input),
});
