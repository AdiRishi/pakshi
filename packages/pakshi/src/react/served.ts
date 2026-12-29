import { authorError } from "@repo/module/site";

import type { ComeBack } from "../page/action.ts";
import { about, type ActionDescription } from "../page/call.ts";
import type { FormAnswer } from "../page/in-browser.ts";
import type { Action, Query } from "../page/types.ts";

/** What a component needs of an action or a query, on the server and in the browser. */
interface Served {
  readonly kind: "action" | "query";
  readonly url?: string;
  readonly describeForm?: () => ActionDescription;
  /** Only the browser has these three. */
  readonly send?: (data: FormData, form: string) => Promise<FormAnswer>;
  readonly describe?: () => Promise<ActionDescription>;
  readonly comeBack?: (forWhom: string) => Promise<ComeBack>;
}

export function servedBy<I, O, C extends string>(one: Action<I, O, C> | Query<I, O>) {
  // SAFETY: Both functions put it there, and so does the file that the plugin gives to the browser.
  const { [about]: served } = one as { readonly [about]?: Served };
  if (served) return served;
  throw authorError(
    "This isn't an action or a query. Export it as `export const name = action(...)` from a file in src.",
  );
}
