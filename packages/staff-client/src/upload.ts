import { mostInOneGo } from "@repo/files/sizes";
import type { Input, Output } from "@repo/module/contract";

import type { StaffCall } from "./contracts.ts";
import { StaffCallFailed, UploadCanceled } from "./errors.ts";

type Uploaded = Output<StaffCall, "files.finish_upload">;

export interface UploadOptions {
  /** From the field that the file is for. */
  readonly accepts: Input<StaffCall, "files.start_upload">["accepts"];
  /** Gets a number from 0 to 1 after each part. */
  readonly onProgress?: (share: number) => void;
  /**
   * Stops it at once. What has arrived stays, so that the same file can go on later. With
   * `new UploadCanceled()` as the reason, it is thrown away.
   */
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
    signal: AbortSignal,
  ) => Promise<Output<StaffCall, "files.start_upload">>;
  readonly sendPart: (
    id: string,
    number: number,
    part: Blob,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly finish: (id: string, signal?: AbortSignal) => Promise<Uploaded>;
  readonly cancel: (id: string, signal: AbortSignal) => Promise<null>;
}
type Begun = Awaited<ReturnType<Steps["start"]>>;

/** Seconds to wait before a part is sent again. It gives a lost connection a minute to come back. */
const waits = [1, 3, 8, 15, 30];

const wait = (seconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, seconds * 1000);
  });

/** How long the next upload of a file waits for the Runtime to hear that the last one has stopped. */
const mostCleanup = 10_000;

async function unlessAborted<Value>(work: Promise<Value>, signal: AbortSignal | undefined) {
  signal?.throwIfAborted();
  return Promise.race([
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
export function uploader({ sendWhole, start, sendPart, finish, cancel }: Steps) {
  const underWay = new Map<string, Promise<void>>();

  async function sendParts(
    file: File,
    begun: Promise<Begun>,
    { onProgress, signal }: UploadOptions,
  ): Promise<Uploaded> {
    const { id, partBytes, arrived } = await unlessAborted(begun, signal);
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
    return persist(() => finish(id, signal), signal);
  }

  return async (file: File, options: UploadOptions): Promise<Uploaded> => {
    const { accepts, onProgress, signal } = options;
    if (file.size <= mostInOneGo) {
      onProgress?.(0);
      const uploaded = await persist(() => sendWhole(file, accepts, signal), signal);
      onProgress?.(1);
      return uploaded;
    }
    const { name, type, size: bytes, lastModified: modified } = file;
    // The Runtime knows an unfinished upload by these, so two at once would share its parts.
    const key = JSON.stringify([name, type, bytes, modified]);
    for (let other = underWay.get(key); other; other = underWay.get(key))
      await unlessAborted(other, signal);
    signal?.throwIfAborted();

    const cleanup = new AbortController();
    // Without its answer, nobody would know which upload to throw away.
    const begun = start({ name, type, bytes, modified, accepts }, cleanup.signal);
    const upload = sendParts(file, begun, options);
    const letGo = async () => {
      if (signal?.aborted) {
        const timer = setTimeout(() => cleanup.abort(), mostCleanup);
        try {
          const { id } = await begun;
          if (signal.reason instanceof UploadCanceled) await cancel(id, cleanup.signal);
        } catch {
          // The Runtime throws away what is left after some days.
        }
        clearTimeout(timer);
      }
      underWay.delete(key);
    };
    underWay.set(
      key,
      upload.then(() => {
        underWay.delete(key);
      }, letGo),
    );
    return upload;
  };
}
