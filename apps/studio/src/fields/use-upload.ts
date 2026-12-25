import type { UploadOptions } from "@repo/staff-client";
import { useEffect, useRef, useState } from "react";

import { api } from "../api.ts";

type Uploaded = Awaited<ReturnType<typeof api.upload>>;

/** Sends one file at a time. Leaving the page stops it, and the same file goes on later. */
export function useUpload(accepts: UploadOptions["accepts"], onDone: (file: Uploaded) => void) {
  const [share, setShare] = useState<number>();
  const [error, setError] = useState<Error>();
  const running = useRef<AbortController>(null);
  useEffect(() => () => running.current?.abort(), []);

  async function run(file: File) {
    running.current?.abort();
    const control = new AbortController();
    running.current = control;
    setError(undefined);
    setShare(0);
    try {
      const uploaded = await api.upload(file, {
        accepts,
        onProgress: setShare,
        signal: control.signal,
      });
      if (!control.signal.aborted) onDone(uploaded);
    } catch (problem) {
      if (!control.signal.aborted)
        setError(problem instanceof Error ? problem : new Error(String(problem)));
    }
    if (running.current === control) setShare(undefined);
  }

  return {
    /** From 0 to 1 while a file is on its way. */
    share,
    error,
    send: (file: File) => {
      run(file).catch(reportError);
    },
    stop: () => {
      running.current?.abort();
      setShare(undefined);
    },
  };
}
