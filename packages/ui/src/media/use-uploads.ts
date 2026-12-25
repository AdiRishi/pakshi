import { useEffect, useRef, useState } from "react";

import { inBackground } from "../app/in-background.ts";
import { toError } from "../app/to-error.ts";
import { useLatest } from "../app/use-latest.ts";
import type { Medium, Upload } from "./medium.ts";

export interface RunningUpload {
  readonly id: string;
  readonly file: File;
  /** From 0 to 1. */
  readonly progress: number;
  readonly error?: Error;
}

/** Sends files at the same time. Each one is given to `onDone` as soon as it is stored. */
export function useUploads(upload: Upload, onDone: (medium: Medium) => void) {
  const [running, setRunning] = useState<readonly RunningUpload[]>([]);
  const stops = useRef(new Map<string, AbortController>());
  const started = useRef(0);
  const done = useLatest(onDone);
  useEffect(() => {
    const { current } = stops;
    return () => {
      for (const stop of current.values()) stop.abort();
    };
  }, []);

  const remove = (id: string) => {
    stops.current.get(id)?.abort();
    stops.current.delete(id);
    setRunning((now) => now.filter((one) => one.id !== id));
  };

  async function start(file: File) {
    const id = String((started.current += 1));
    const stop = new AbortController();
    const update = (change: Partial<RunningUpload>) =>
      setRunning((now) => now.map((one) => (one.id === id ? { ...one, ...change } : one)));
    stops.current.set(id, stop);
    setRunning((now) => [...now, { id, file, progress: 0 }]);
    try {
      const medium = await upload(file, {
        signal: stop.signal,
        onProgress: (progress) => update({ progress }),
      });
      if (stop.signal.aborted) return;
      done.read()(medium);
      remove(id);
    } catch (thrown) {
      if (!stop.signal.aborted) update({ error: toError(thrown) });
    }
  }

  return {
    running,
    remove,
    start: (files: readonly File[]) => {
      for (const file of files) inBackground(start(file));
    },
    retry: ({ id, file }: RunningUpload) => {
      remove(id);
      inBackground(start(file));
    },
  };
}
