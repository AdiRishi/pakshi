import type { Answer } from "../calling/calls.ts";
import { type Context, isInQuery } from "../calling/context.ts";

/**
 * The account of the visitor, or `null`. Without a cookie nobody has to be asked. All queries of a page
 * that somebody opens share one answer, because each question is a trip to the place of the site's
 * records. An action asks anew, because it can have changed the account.
 */
export async function whoIsHere(context: Context): Promise<Answer<"accounts.current">> {
  const { site, visitor, isOpened } = context;
  if (visitor && !visitor.session && site.definition.accounts?.join !== "app") return null;
  if (!isOpened || !isInQuery()) return site.ask("accounts.current", {});
  const account = await (context.account ??= site.ask("accounts.current", {}));
  return account && { ...account };
}
