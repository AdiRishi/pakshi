// Copied from pakshi 0.0.0. Keep this line, because an update reads it.
import { action, field, go, query } from "pakshi";

import { site } from "../site";

/** What the page shows. Everything that it returns is in the page, so name only what somebody sees. */
export const openAccount = query({
  signedIn: true,
  run: async ({ account: { email, name, phone, wantsLetters } }) => ({
    email,
    name,
    phone,
    wantsLetters,
    passkeys: await site.accounts.passkeys.list(),
  }),
});

export const saveDetails = action({
  signedIn: true,
  input: {
    name: field.text({ optional: true, maxLength: 200 }),
    phone: field.text({ optional: true, format: "phone" }),
    wantsLetters: field.boolean(),
  },
  run: async ({ input }) => {
    await site.accounts.save(input);
  },
});

export const removePasskey = action({
  signedIn: true,
  input: { id: field.text() },
  run: ({ input }) => site.accounts.passkeys.remove(input.id),
});

export const signOut = action({
  input: { everywhere: field.boolean() },
  run: async ({ input }) => {
    await site.accounts.signOut(input);
    return go("/");
  },
});
