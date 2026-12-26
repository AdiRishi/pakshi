import * as Context from "effect/Context";

/**
 * How many codes for signing in the host of a site sends in a day. `null` where the owner's own account
 * does. Whoever lets people sign in stops strangers before that, so that some are left for the others.
 */
export class CodesADay extends Context.Service<CodesADay, { readonly most: number | null }>()(
  "@repo/module/CodesADay",
) {}
