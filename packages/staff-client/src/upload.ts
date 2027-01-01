import { mostInOneGo } from "@repo/files/sizes";
import type { Input, Output } from "@repo/module/contract";

import type { StaffCall } from "./contracts.ts";
import { StaffCallFailed } from "./errors.ts";

type Uploaded = Output<StaffCall, "files.finish_upload">;

export interface UploadOptions {
  /** From the field that the file is for. */
  readonly accepts: Input<StaffCall, "files.start_upload">["accepts"];
  /** Gets the ID that `files.cancel_upload` takes. A small file has none, and only `signal` stops it. */
  readonly onStart?: (id: string) => void;
  /** Gets a number from 0 to 1 after each part. */
  readonly onProgress?: (share: number) => void;
  readonly signal?: AbortSignal;
}

interface Steps {
  readonly sendWhole: (
    file: File,
    accepts: UploadOptions["accepts"],
    signal?: AbortSignal,
  ) => Promise<Uploaded>;
  readonly start: (
    input: Input<StaffCall, "files.start_upload">,
  ) => Promise<Output<StaffCall, "files.start_upload">>;
  readonly sendPart: (
    id: string,
    number: number,
    part: Blob,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly finish: (id: string) => Promise<Uploaded>;
}

/** Seconds to wait before a part is sent again. It gives a lost connection a minute to come back. */
const waits = [1, 3, 8, 15, 30];

const wait = (seconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, seconds * 1000);
  });

async function unlessAborted(work: Promise<void>, signal: AbortSignal | undefined) {
  signal?.throwIfAborted();
  await Promise.race([
    work,
    new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  ]);
}

async function persist<Answer>(send: () => Promise<Answer>, signal: AbortSignal | undefined) {
  for (const seconds of waits) {
    try {
      return await send();
    } catch (error) {
      if (signal?.aborted || !(error instanceof StaffCallFailed)) throw error;
      await unlessAborted(wait(seconds), signal);
    }
  }
  return send();
}

/**
 * Sends a small file whole, and any other in parts. When it gives up because the connection is gone, starting the same file
 * again goes on where it stopped, also after the page was closed.
 */
export async function uploadFile(
  file: File,
  { accepts, onStart, onProgress, signal }: UploadOptions,
  { sendWhole, start, sendPart, finish }: Steps,
): Promise<Uploaded> {
  if (file.size <= mostInOneGo) {
    onProgress?.(0);
    const uploaded = await persist(() => sendWhole(file, accepts, signal), signal);
    onProgress?.(1);
    return uploaded;
  }
  const { id, partBytes, arrived } = await start({
    name: file.name,
    type: file.type,
    bytes: file.size,
    modified: file.lastModified,
    accepts,
  });
  onStart?.(id);
  const count = Math.ceil(file.size / partBytes);
  let sent = arrived.length;
  onProgress?.(sent / count);
  for (let number = 1; number <= count; number += 1) {
    if (arrived.includes(number)) continue;
    signal?.throwIfAborted();
    const part = file.slice((number - 1) * partBytes, number * partBytes);
    await persist(() => sendPart(id, number, part, signal), signal);
    sent += 1;
    onProgress?.(sent / count);
  }
  signal?.throwIfAborted();
  return persist(() => finish(id), signal);
}
