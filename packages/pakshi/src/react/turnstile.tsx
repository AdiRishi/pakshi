import type { Action } from "../page/types.ts";
import { servedBy } from "./served.ts";

/** Put beside the submit button for a protected action called with useAction. */
export function Turnstile<I, V, C extends string>({
  action,
}: {
  readonly action: Action<I, V, C>;
}) {
  return <div data-pakshi-action={servedBy(action).url} />;
}
