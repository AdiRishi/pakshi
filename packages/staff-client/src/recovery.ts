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

/** What became of one submission. `typed` is what the person had filled in for it. */
export type Outcome<Value, Typed> =
  | { readonly status: "saved"; readonly value: Value; readonly typed: Typed }
  /**
   * An earlier submission was saved after all, and this one wasn't, because it says something else.
   * `typed` is missing if several could be the one that was saved.
   */
  | { readonly status: "saved_earlier"; readonly refusal: StaffRefusal; readonly typed?: Typed }
  /** With `isUnsure`, an earlier submission may still have been saved. Nobody could tell. */
  | { readonly status: "refused"; readonly refusal: StaffRefusal; readonly isUnsure: boolean }
  /** No answer came. It may have been saved. */
  | { readonly status: "unanswered"; readonly error: Error };

interface Submission<Value, Typed> {
  readonly typed: Typed;
  readonly send: () => Promise<Value>;
}

/** One thing that a person decides, from the first time that they press the button until it is saved. */
export interface Decision<Typed> {
  /** What may have been saved without an answer, the oldest first. */
  readonly unanswered: readonly Typed[];
  /**
   * Sends what they typed under the key of this decision, which stays until something is saved under
   * it. So at most one of its submissions is saved, in whatever order they arrive. While one is on its
   * way, pressing the button again waits for that one.
   */
  readonly send: <const Name extends RecordedCall>(
    call: Name,
    input: (key: string) => Input<StaffCall, Name>,
    typed: Typed,
  ) => Promise<Outcome<Output<StaffCall, Name>, Typed>>;
  /** Sends exactly the same once more as the last one without an answer. */
  readonly settle: () => Promise<Outcome<unknown, Typed> | undefined>;
  /** They no longer ask what became of it, so what they send next is another decision. */
  readonly giveUp: () => void;
}

export function decide<Typed = void>(
  client: Pick<StaffClient, "call">,
  first: string = crypto.randomUUID(),
): Decision<Typed> {
  let key = first;
  let unanswered: readonly Submission<unknown, Typed>[] = [];
  let running: Promise<unknown> | undefined;

  const beginAnother = () => {
    key = crypto.randomUUID();
    unanswered = [];
  };

  async function submit<Value>(
    submission: Submission<Value, Typed>,
  ): Promise<Outcome<Value, Typed>> {
    const { typed, send } = submission;
    try {
      const value = await send();
      beginAnother();
      return { status: "saved", value, typed };
    } catch (error) {
      if (!(error instanceof StaffRefusal)) {
        unanswered = [...unanswered.filter((one) => one !== submission), submission];
        return {
          status: "unanswered",
          error: Error.isError(error) ? error : new Error(String(error)),
        };
      }
      if (error.earlier === "saved") {
        const [only, ...others] = unanswered.filter((one) => one !== submission);
        beginAnother();
        return {
          status: "saved_earlier",
          refusal: error,
          ...(only && !others.length && { typed: only.typed }),
        };
      }
      if (error.earlier === "none") unanswered = [];
      return { status: "refused", refusal: error, isUnsure: unanswered.length > 0 };
    }
  }

  /** Two at once would leave open which of them an answer is about. */
  async function alone<Value>(submission: Submission<Value, Typed>) {
    while (running) await running;
    const work = submit(submission);
    running = work;
    try {
      return await work;
    } finally {
      running = undefined;
    }
  }

  return {
    get unanswered() {
      return unanswered.map(({ typed }) => typed);
    },
    send: (call, input, typed) => {
      const asked = input(key);
      return alone({ typed, send: () => client.call(call, asked) });
    },
    settle: async () => {
      const last = unanswered.at(-1);
      return last && alone(last);
    },
    giveUp: beginAnother,
  };
}
