import { type ComponentProps, useEffect, useRef, useState } from "react";

import { Problem } from "./forms";

/**
 * Records in the browser, so that nobody has to look for a file on their phone. The recording goes into
 * the input for a file, as if somebody had chosen it there.
 */
export function Recorder(field: ComponentProps<"input">) {
  const input = useRef<HTMLInputElement>(null);
  const capture = useRef<{ stream?: MediaStream }>(null);
  const [status, setStatus] = useState<"idle" | "asking" | "refused" | MediaRecorder>("idle");
  const recording = typeof status !== "string";
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  // The form empties itself once Asha has the recording.
  useEffect(() => {
    const form = input.current?.form;
    function discard() {
      if (capture.current?.stream) stopTracks(capture.current.stream);
      capture.current = null;
    }
    function forget() {
      discard();
      setPreview(null);
      setStatus("idle");
    }
    form?.addEventListener("reset", forget);
    return () => {
      form?.removeEventListener("reset", forget);
      discard();
    };
  }, []);

  function keep(file: File | null) {
    const chosen = new DataTransfer();
    if (file) chosen.items.add(file);
    if (input.current) input.current.files = chosen.files;
    setPreview(file && URL.createObjectURL(file));
  }

  const begin = async () => {
    setStatus("asking");
    capture.current = {};
    const attempt = capture.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (capture.current !== attempt) return stopTracks(stream);
      attempt.stream = stream;
      const parts: Blob[] = [];
      const next = new MediaRecorder(stream);
      next.addEventListener("dataavailable", ({ data }) => parts.push(data));
      next.addEventListener("stop", () => {
        if (capture.current !== attempt) return;
        stopTracks(stream);
        capture.current = null;
        const [type = "audio/webm"] = next.mimeType.split(";");
        keep(new File(parts, `singing.${type.split("/")[1]}`, { type }));
        setStatus("idle");
      });
      next.start();
      setStatus(next);
    } catch {
      if (capture.current !== attempt) return;
      if (attempt.stream) stopTracks(attempt.stream);
      capture.current = null;
      setStatus("refused");
    }
  };

  return (
    <div className="grid gap-5">
      {preview ? (
        <div className="grid gap-3">
          {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- It was sung a moment ago. */}
          <audio src={preview} controls />
          <button type="button" className="button-quiet" onClick={() => keep(null)}>
            Sing it again
          </button>
        </div>
      ) : (
        <div>
          <button
            type="button"
            className="button w-full"
            disabled={status === "asking"}
            onClick={() => (recording ? status.stop() : void begin())}
          >
            {recording ? "Stop, that was it" : "Record now"}
          </button>
          {recording && <output className="mt-2 block">I am listening. Sing!</output>}
          <Problem>
            {status === "refused" &&
              "Your browser doesn’t let me use the microphone. Allow it, or choose a recording below."}
          </Problem>
        </div>
      )}
      <label className={preview ? "hidden" : "block"}>
        <span className="font-semibold">Or choose a recording that you have</span>
        <input {...field} ref={input} className="file:button-quiet mt-1 block w-full file:mr-3" />
        <span className="text-slate">Up to 20 MB, about ten minutes of sound.</span>
      </label>
    </div>
  );
}

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}
