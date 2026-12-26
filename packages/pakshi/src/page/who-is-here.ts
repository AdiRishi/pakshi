import type { Context } from "../calling/context.ts";

/** The account of the visitor, or `null`. Without a cookie nobody has to be asked. */
export const whoIsHere = async ({ site, visitor }: Pick<Context, "site" | "visitor">) =>
  visitor?.session ? site.ask("accounts.current", {}) : null;
