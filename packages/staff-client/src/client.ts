import type { Refusal } from "@repo/runtime/contract";

import type { Input, Output, SignInCall, StaffCall, Tag } from "./contracts.ts";
import { StaffCallFailed, StaffRefusal } from "./errors.ts";

type Answer<Value> =
  | { readonly ok: Value }
  | { readonly refused: typeof Refusal.Encoded }
  | { readonly failed: string };

type Fetch = (path: string, init: RequestInit) => Promise<Response>;

/** Files travel beside the message, and `{ $file: 0 }` in the input stands for the first one. */
function bodyOf(message: string, files: readonly File[]) {
  if (!files.length) return message;
  const form = new FormData();
  form.set("call", message);
  files.forEach((file, index) => form.set(String(index), file));
  return form;
}

/** Studio's way to the Runtime that serves it. Both methods throw `StaffRefusal` when refused. */
export interface StaffClient {
  /** Asks as whoever is signed in. */
  readonly call: <const Name extends Tag<StaffCall>>(
    call: Name,
    input: Input<StaffCall, Name>,
    files?: readonly File[],
  ) => Promise<Output<StaffCall, Name>>;
  /** Asks before anybody has signed in. */
  readonly signIn: <const Name extends Tag<SignInCall>>(
    call: Name,
    input: Input<SignInCall, Name>,
  ) => Promise<Output<SignInCall, Name>>;
}

/** `send` is `fetch`, unless something other than a browser asks. */
export function createStaffClient(send: Fetch = (path, init) => fetch(path, init)): StaffClient {
  async function ask<Value>(path: string, message: string, files: readonly File[] = []) {
    let answer: Answer<Value>;
    try {
      const response = await send(path, { method: "POST", body: bodyOf(message, files) });
      answer = await response.json();
    } catch (cause) {
      throw new StaffCallFailed("Pakshi didn't answer. Check your connection and try again.", {
        cause,
      });
    }
    if ("ok" in answer) return answer.ok;
    if ("refused" in answer) throw new StaffRefusal(answer.refused);
    throw new StaffCallFailed(answer.failed);
  }

  return {
    call: (call, input, files) => ask("/staff/call", JSON.stringify({ call, input }), files),
    signIn: (call, input) => ask("/staff/sign-in", JSON.stringify({ call, input })),
  };
}
