import type { Input, Output, Tag } from "@repo/module/contract";

import type { StaffClient } from "./client.ts";
import type { StaffCall } from "./contracts.ts";
import { StaffRefusal } from "./errors.ts";

type Recorded<Calls> = Calls extends { readonly recorded: infer Key }
  ? [Key] extends [never]
    ? never
    : Calls
  : never;
/** The calls whose answer can be asked for again, because the Runtime records each decision. */
export type RecordedCall = Tag<Recorded<StaffCall>>;

declare const ofDecision: unique symbol;
/** Names one decision. Only a decision gives it, so that nobody sends one under a key of their own. */
export type DecisionKey = string & { readonly [ofDecision]: true };

/**
 * The input of a recorded call with the key in the place that its contract says in `recorded`. The key
 * is needed here also where the contract lets the site's code leave it out.
 */
type Keyed<Name extends RecordedCall> = Input<StaffCall, Name> & {
  readonly [
    Key in Extract<StaffCall, { readonly _tag: Name; readonly recorded: string }>["recorded"]
  ]: DecisionKey;
};

/** What became of one submission. `typed` is what the person had filled in for it. */
export type Outcome<Value, Typed> =
  | { readonly status: "saved"; readonly value: Value; readonly typed: Typed }
  /**
   * An earlier submission was saved after all, and this one wasn't, because it says something else.
   * `typed` is missing if several could be the one that was saved.
   */
  | { readonly status: "saved_earlier"; readonly refusal: StaffRefusal; readonly typed?: Typed }
  /**
   * This one wasn't saved. With `isUnsure`, an earlier one got no answer, and it may be saved already or
   * still arrive.
   */
  | { readonly status: "refused"; readonly refusal: StaffRefusal; readonly isUnsure: boolean }
  /** No answer came. It may have been saved. */
  | { readonly status: "unanswered"; readonly error: Error }
  /** Another submission of this decision is still on its way, so this one wasn't sent. */
  | { readonly status: "busy" };

/** What was sent, as it was then. Whoever goes on typing in the same object changes nothing of it. */
interface Submission<Value, Typed> {
  readonly typed: Typed;
  readonly send: () => Promise<Value>;
  /** Two with the same content are one, because either of them answers for the other. */
  readonly content: string;
}

/** One thing that a person decides, from the first time that they press the button until it is saved. */
export interface Decision<Typed> {
  /**
   * What got no answer, the oldest first, as copies. It may be saved, or arrive later. Only an answer
   * that something was saved under the key ends that. A refusal of another submission doesn't.
   */
  readonly unanswered: readonly Typed[];
  /**
   * Sends what they typed under the key of this decision, which stays until something is saved under
   * it. So at most one of its submissions is saved, in whatever order they arrive. It sends nothing
   * while another one is on its way, because that could make a second decision of a double click.
   */
  readonly send: <const Name extends RecordedCall>(
    call: Name,
    input: (key: DecisionKey) => Keyed<Name>,
    typed: Typed,
  ) => Promise<Outcome<Output<StaffCall, Name>, Typed>>;
  /**
   * Sends the last submission without an answer again, word for word. This is a write and no question:
   * if that one never arrived, it is saved now. So call it when the person asks for that, or when what
   * they saw is out of date for certain, and the Runtime can only repeat its answer or refuse. It waits
   * for one that is on its way, and does nothing if that has settled it.
   */
  readonly settle: () => Promise<Outcome<unknown, Typed> | undefined>;
  /** Resolves once nothing is on its way. */
  readonly whenIdle: () => Promise<void>;
  /**
   * They no longer ask what became of it, so what they send next is another decision. What got no answer
   * can still be saved, so show them first what is there now.
   */
  readonly giveUp: () => void;
}

/** All that belongs to one key. An answer that comes late changes only its own. */
interface Attempt<Typed> {
  readonly key: DecisionKey;
  unanswered: readonly Submission<unknown, Typed>[];
  running: Promise<unknown> | undefined;
}

export function decide<Typed = void>(
  client: Pick<StaffClient, "call">,
  first: string = crypto.randomUUID(),
): Decision<Typed> {
  const attemptAt = (key: string): Attempt<Typed> => ({
    // SAFETY: This is the one place that names a decision.
    key: key as DecisionKey,
    unanswered: [],
    running: undefined,
  });
  let now = attemptAt(first);
  const beginAnother = () => {
    now = attemptAt(crypto.randomUUID());
  };
  const end = (attempt: Attempt<Typed>) => {
    attempt.unanswered = [];
    if (now === attempt) beginAnother();
  };

  async function submit<Value>(
    attempt: Attempt<Typed>,
    submission: Submission<Value, Typed>,
  ): Promise<Outcome<Value, Typed>> {
    const { typed, send, content } = submission;
    const others = attempt.unanswered.filter((one) => one.content !== content);
    try {
      const value = await send();
      end(attempt);
      return { status: "saved", value, typed };
    } catch (error) {
      if (!(error instanceof StaffRefusal)) {
        attempt.unanswered = [...others, submission];
        return {
          status: "unanswered",
          error: Error.isError(error) ? error : new Error(String(error)),
        };
      }
      if (error.earlier === "saved") {
        end(attempt);
        const [only, ...more] = others;
        return {
          status: "saved_earlier",
          refusal: error,
          ...(only && !more.length && { typed: only.typed }),
        };
      }
      return { status: "refused", refusal: error, isUnsure: attempt.unanswered.length > 0 };
    }
  }

  async function start<Value>(attempt: Attempt<Typed>, submission: Submission<Value, Typed>) {
    const work = submit(attempt, submission);
    attempt.running = work;
    try {
      return await work;
    } finally {
      attempt.running = undefined;
    }
  }

  return {
    get unanswered() {
      return structuredClone(now.unanswered.map(({ typed }) => typed));
    },
    send: async (call, input, typed) => {
      const attempt = now;
      if (attempt.running) return { status: "busy" };
      const asked = structuredClone(input(attempt.key));
      return start(attempt, {
        typed: structuredClone(typed),
        send: () => client.call(call, asked),
        content: JSON.stringify([call, asked]),
      });
    },
    settle: async () => {
      const attempt = now;
      // Another one that waited here too can have begun meanwhile.
      while (attempt.running) await attempt.running;
      const last = now === attempt ? attempt.unanswered.at(-1) : undefined;
      return last && start(attempt, last);
    },
    whenIdle: async () => {
      while (now.running) await now.running;
    },
    giveUp: beginAnother,
  };
}
