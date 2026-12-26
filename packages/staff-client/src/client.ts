import { staffCallPath, staffSignInPath, staffUploadPath } from "@repo/definition/hosting";
import type { Json, WireRefusal } from "@repo/definition/wire";
import type { Input, ManyAsked, ManyDone, Output, Selection, Tag } from "@repo/module/contract";

import type { SignInCall, StaffCall } from "./contracts.ts";
import { StaffCallFailed, StaffRefusal } from "./errors.ts";
import { uploadFile, type UploadOptions } from "./upload.ts";

type Answer<Value> =
  | { readonly ok: Value }
  | { readonly refused: WireRefusal }
  | { readonly failed: string; readonly request?: string };

/** Cloudflare itself answers with a page if the Runtime couldn't. */
function readAnswer<Value>(text: string): Answer<Value> {
  try {
    return JSON.parse(text);
  } catch {
    return { failed: "Something went wrong in Pakshi." };
  }
}

type Fetch = (path: string, init: RequestInit) => Promise<Response>;

/** Files travel beside the message, and `{ $file: 0 }` in the input stands for the first one. */
function bodyOf(message: string, files: readonly File[]) {
  if (!files.length) return message;
  const form = new FormData();
  form.set("call", message);
  files.forEach((file, index) => form.set(String(index), file));
  return form;
}

interface ManyOptions {
  /** `crypto.randomUUID()` for each time that somebody begins, and not for each try. */
  readonly id: string;
  readonly onProgress?: (done: number) => void;
  readonly signal?: AbortSignal;
}
export type ManyResult = Omit<ManyDone, "left">;

/** Studio's way to the Runtime that serves it. Both methods throw `StaffRefusal` when refused. */
export interface StaffClient {
  /** Asks as whoever is signed in. */
  readonly call: <const Name extends Tag<StaffCall>>(
    call: Name,
    input: Input<StaffCall, Name>,
    options?: { readonly files?: readonly File[]; readonly signal?: AbortSignal },
  ) => Promise<Output<StaffCall, Name>>;
  /** A sandboxed Studio page can ask only for the reads that the Runtime allows it. */
  readonly pageQuery: (page: string, call: string, input: Json) => Promise<Json>;
  /**
   * Does an operation to each of what somebody chose, a few at a time. One that is refused doesn't
   * stop the others, and neither does one that a colleague has changed since. Nothing is done before
   * the first `onProgress`.
   */
  readonly callMany: <const Name extends Tag<StaffCall>>(
    call: Name,
    input: Omit<
      Input<StaffCall, Name>,
      "id" | "accountId" | "payment" | "membership" | "version" | "revision"
    >,
    selection: Selection,
    options: ManyOptions,
  ) => Promise<ManyResult>;
  /**
   * Goes on with a `callMany` that stopped, such as when the window closed. The Runtime knows for a
   * day what was chosen and what is done.
   */
  readonly goOnWithMany: (call: Tag<StaffCall>, options: ManyOptions) => Promise<ManyResult>;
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

/** What the door reads. The Runtime checks it, and the types of `StaffClient` say what fits. */
interface Message {
  readonly call: string;
  readonly input: unknown;
  readonly many?: ManyAsked;
}

interface Options {
  /** `fetch`, unless something other than a browser asks. */
  readonly send?: Fetch;
  /** The one for sentences of the Runtime: "en" or "fr". */
  readonly language?: () => string;
  /**
   * The ID of a role, for an owner who wants to see what it sees. The Runtime then answers with the
   * rights of that role, and refuses everything that would change something.
   */
  readonly asRole?: () => string | null;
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
  asRole = () => null,
  onRefusal,
  askForCode,
}: Options = {}): StaffClient {
  async function ask<Value>(path: string, init: RequestInit) {
    let text: string;
    try {
      const role = asRole();
      const headers = {
        "Pakshi-Language": language(),
        ...(role !== null && { "Pakshi-Role": encodeURIComponent(role) }),
      };
      const response = await send(path, { ...init, headers });
      text = await response.text();
    } catch (cause) {
      if (init.signal?.aborted) throw cause;
      throw new StaffCallFailed("Pakshi didn't answer. Check your connection and try again.", {
        cause,
      });
    }
    const answer = readAnswer<Value>(text);
    if ("ok" in answer) return answer.ok;
    if ("refused" in answer) {
      const refusal = new StaffRefusal(answer.refused);
      if (path !== staffSignInPath) onRefusal?.(refusal);
      throw refusal;
    }
    throw new StaffCallFailed(answer.failed, { request: answer.request ?? null });
  }

  const post = <Value>(
    path: string,
    message: string,
    files: readonly File[] = [],
    signal?: AbortSignal,
  ) =>
    ask<Value>(path, { method: "POST", body: bodyOf(message, files), ...(signal && { signal }) });
  /** Sends it again with a code as long as the Runtime asks for one and somebody gives it. */
  async function askWithCode<Value>(
    message: Message,
    { files, signal }: { readonly files?: readonly File[]; readonly signal?: AbortSignal } = {},
  ): Promise<Value> {
    let code: string | null | undefined;
    for (;;)
      try {
        // Without `await`, a refusal would pass by the `catch`.
        return await post(staffCallPath, JSON.stringify({ ...message, code }), files, signal);
      } catch (error) {
        const takesCode =
          error instanceof StaffRefusal &&
          error.code === "second_step" &&
          error.fields.includes("code");
        code = takesCode ? await askForCode?.(error) : null;
        if (code === null || code === undefined) throw error;
      }
  }
  const call: StaffClient["call"] = (call, input, options) => askWithCode({ call, input }, options);
  /** The selection only counts in the first request, and so does the input. */
  async function doMany(
    { call, input }: Omit<Message, "many">,
    selection: Selection | null,
    { id, onProgress, signal }: ManyOptions,
  ): Promise<ManyResult> {
    const goOn = (chosen: Selection | null) => {
      const many: ManyAsked = { id, selection: chosen };
      return askWithCode<ManyDone>({ call, input, many }, signal && { signal });
    };
    let answer = await goOn(selection);
    while (answer.left > 0) {
      onProgress?.(answer.done);
      answer = await goOn(null);
    }
    onProgress?.(answer.done);
    const { left: _, ...result } = answer;
    return result;
  }

  return {
    call,
    pageQuery: (page, call, input) => post(staffCallPath, JSON.stringify({ page, call, input })),
    callMany: (call, input, selection, options) => doMany({ call, input }, selection, options),
    goOnWithMany: (call, options) => doMany({ call, input: {} }, null, options),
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
