// Copied from pakshi 0.0.0. Keep this line, because an update reads it.
import { action, field, go, query } from "pakshi";

import { site } from "../site";

/** The page of the server and that of the browser have to say the same time. */
const when = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: site.timeZone,
});

async function listPasskeys() {
  const here = new URL(site.url("/")).hostname;
  const passkeys = await site.accounts.passkeys.list();
  return passkeys.map(({ id, host, browser, system, createdAt }) => ({
    id,
    browser,
    system,
    added: when.format(createdAt),
    /** The site's other address, if the passkey only works there. */
    elsewhere: host === here ? null : host,
  }));
}

/** What the page shows. Everything that it returns is in the page, so name only what somebody sees. */
export const openAccount = query({
  signedIn: true,
  run: async ({ account: { email, name, phone, wantsLetters } }) => ({
    email,
    name,
    phone,
    wantsLetters,
    passkeys: await listPasskeys(),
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
