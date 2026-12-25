import { staffCallPath, staffSignInPath, staffUploadPath } from "@repo/definition/hosting";
import type { Input, Output, Refusal, Tag } from "@repo/module/contract";

import type { SignInCall, StaffCall } from "./contracts.ts";
import { StaffCallFailed, StaffRefusal } from "./errors.ts";
import { uploadFile, type UploadOptions } from "./upload.ts";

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
    options?: { readonly files?: readonly File[]; readonly signal?: AbortSignal },
  ) => Promise<Output<StaffCall, Name>>;
  /**
   * Uploads a photo, a document or a video of up to 5 GB. If it throws `StaffCallFailed`, the same
   * call with the same file goes on where it stopped.
   */
  readonly upload: (
    file: File,
    options: UploadOptions,
  ) => Promise<Output<StaffCall, "files.finish_upload">>;
  /** Asks before anybody has signed in. */
  readonly signIn: <const Name extends Tag<SignInCall>>(
    call: Name,
    input: Input<SignInCall, Name>,
  ) => Promise<Output<SignInCall, Name>>;
}

interface Options {
  /** `fetch`, unless something other than a browser asks. */
  readonly send?: Fetch;
  /** The one for sentences of the Runtime: "en" or "fr". */
  readonly language?: () => string;
  /** Hears about each refusal of a call by somebody who has signed in, such as `signed_out`. */
  readonly onRefusal?: (refusal: StaffRefusal) => void;
  /**
   * Asks for the code that their authenticator app shows, for a call that needs one each time. It
   * hears why the last code was refused, and gives `null` if they go back. The call then runs again.
   */
  readonly askForCode?: (refusal: StaffRefusal) => Promise<string | null>;
}

export function createStaffClient({
  send = (path, init) => fetch(path, init),
  language = () => "en",
  onRefusal,
  askForCode,
}: Options = {}): StaffClient {
  async function ask<Value>(path: string, init: RequestInit) {
    let answer: Answer<Value>;
    try {
      const response = await send(path, { ...init, headers: { "Pakshi-Language": language() } });
      answer = await response.json();
    } catch (cause) {
      if (init.signal?.aborted) throw cause;
      throw new StaffCallFailed("Pakshi didn't answer. Check your connection and try again.", {
        cause,
      });
    }
    if ("ok" in answer) return answer.ok;
    if ("refused" in answer) {
      const refusal = new StaffRefusal(answer.refused);
      if (path !== staffSignInPath) onRefusal?.(refusal);
      throw refusal;
    }
    throw new StaffCallFailed(answer.failed);
  }

  const post = <Value>(
    path: string,
    message: string,
    files: readonly File[] = [],
    signal?: AbortSignal,
  ) =>
    ask<Value>(path, { method: "POST", body: bodyOf(message, files), ...(signal && { signal }) });
  const call: StaffClient["call"] = async (call, input, { files, signal } = {}) => {
    let code: string | null | undefined;
    for (;;)
      try {
        // Without `await`, a refusal would pass by the `catch`.
        return await post(staffCallPath, JSON.stringify({ call, input, code }), files, signal);
      } catch (error) {
        const takesCode =
          error instanceof StaffRefusal &&
          error.code === "second_step" &&
          error.fields.includes("code");
        code = takesCode ? await askForCode?.(error) : null;
        if (code === null || code === undefined) throw error;
      }
  };

  return {
    call,
    upload: (file, options) =>
      uploadFile(file, options, {
        sendWhole: (whole, accepts, signal) =>
          post(
            staffCallPath,
            JSON.stringify({ call: "files.upload", input: { accepts } }),
            [whole],
            signal,
          ),
        start: (input) => call("files.start_upload", input),
        sendPart: (id, number, part, signal) =>
          ask(staffUploadPath.replace(":id", id).replace(":number", String(number)), {
            method: "PUT",
            body: part,
            ...(signal && { signal }),
          }),
        finish: (id) => call("files.finish_upload", { id }),
      }),
    signIn: (call, input) => post(staffSignInPath, JSON.stringify({ call, input })),
  };
}
