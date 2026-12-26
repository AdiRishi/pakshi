import type { UploadOptions } from "@repo/staff-client";
import { useEffect, useRef, useState } from "react";

import { api } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { useWords } from "../i18n/words.ts";
import { countUpload } from "../uploads.ts";
import { words } from "./words.ts";

type Uploaded = Awaited<ReturnType<typeof api.upload>>;

interface Running {
  readonly name: string;
  readonly control: AbortController;
  /** The Runtime's own, once it knows about it. */
  id?: string;
}

/** Sends one file at a time. Leaving the page stops it, and the same file goes on later. */
export function useUpload(accepts: UploadOptions["accepts"], onDone: (file: Uploaded) => void) {
  const { files } = useWords(words);
  const [share, setShare] = useState<number>();
  const [error, setError] = useState<Error>();
  const running = useRef<Running>(null);
  const tell = useRef(files);
  useEffect(() => {
    tell.current = files;
  }, [files]);
  useEffect(
    () => () => {
      if (!running.current) return;
      const { name, control } = running.current;
      control.abort();
      toasts.add({
        type: "error",
        title: tell.current.stopped(name),
        description: tell.current.stoppedHelp,
      });
    },
    [],
  );

  async function run(file: File) {
    running.current?.control.abort();
    const own: Running = { name: file.name, control: new AbortController() };
    const { signal } = own.control;
    running.current = own;
    const finish = countUpload();
    setError(undefined);
    setShare(0);
    try {
      const uploaded = await api.upload(file, {
        accepts,
        onStart: (id) => (own.id = id),
        onProgress: setShare,
        signal,
      });
      if (!signal.aborted) onDone(uploaded);
    } catch (problem) {
      if (!signal.aborted)
        setError(problem instanceof Error ? problem : new Error(String(problem)));
    }
    finish();
    if (running.current !== own) return;
    running.current = null;
    setShare(undefined);
  }

  function cancel() {
    const { control, id } = running.current ?? {};
    running.current = null;
    control?.abort();
    setShare(undefined);
    if (id) api.call("files.cancel_upload", { id }).catch(reportError);
  }

  return {
    /** From 0 to 1 while a file is on its way. */
    share,
    error,
    send: (file: File) => {
      run(file).catch(reportError);
    },
    /** Throws away what has arrived. */
    cancel,
  };
}
