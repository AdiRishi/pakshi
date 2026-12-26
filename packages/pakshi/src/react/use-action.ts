import { useCallback, useState } from "react";

import type { Args } from "../page/input.ts";
import type { Action, Answer } from "../page/types.ts";
import { servedBy } from "./served.ts";

type Refused<V, C extends string> = Extract<Answer<V, C>, { ok: false }>;

interface Outcome<V, C extends string> {
  /** Why the last call saved nothing, with a `message` for the visitor. `null` after one that worked. */
  readonly refused: Refused<V, C> | null;
  /** What the last call returned, if it worked. */
  readonly value: V | undefined;
}

export interface UsedAction<I, V, C extends string> extends Outcome<V, C> {
  /** Does it, and gives the answer. It never fails, also without a connection. */
  readonly run: (...input: Args<I>) => Promise<Answer<V, C>>;
  /** True from the click until the page is fresh. */
  readonly pending: boolean;
}

/**
 * Calls an action from a component, for something that isn't a form. `run` waits until the page has its
 * new data, so "Thank you" never stands above old rows. It follows `go`. An action with
 * `signedIn: true` sends somebody who isn't signed in to do that and back, and then they press again.
 * `<ActionForm>` keeps what they typed and goes on by itself, also with nothing in it but a button.
 */
export function useAction<I, V, C extends string>(action: Action<I, V, C>): UsedAction<I, V, C> {
  servedBy(action);
  const [running, setRunning] = useState(0);
  const [outcome, setOutcome] = useState<Outcome<V, C>>({ refused: null, value: undefined });

  const run = useCallback(
    async (...input: Args<I>) => {
      setRunning((count) => count + 1);
      try {
        const answer = await action(...input);
        setOutcome(
          answer.ok
            ? { refused: null, value: answer.value }
            : { refused: answer, value: undefined },
        );
        return answer;
      } finally {
        setRunning((count) => count - 1);
      }
    },
    [action],
  );
  return { run, pending: running > 0, ...outcome };
}
