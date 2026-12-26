import { type ComponentProps, useEffect, useRef, useState } from "react";

import { Problem } from "./forms";

/**
 * Records in the browser, so that nobody has to look for a file on their phone. The recording goes into
 * the input for a file, as if somebody had chosen it there.
 */
export function Recorder(field: ComponentProps<"input">) {
  const input = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder>(null);
  const [recording, setRecording] = useState(false);
  const [refused, setRefused] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  // The form empties itself once Asha has the recording.
  useEffect(() => {
    const form = input.current?.form;
    const forget = () => setPreview(null);
    form?.addEventListener("reset", forget);
    return () => form?.removeEventListener("reset", forget);
  }, []);

  function keep(file: File | null) {
    const chosen = new DataTransfer();
    if (file) chosen.items.add(file);
    if (input.current) input.current.files = chosen.files;
    setPreview(file && URL.createObjectURL(file));
  }

  const begin = async () => {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setRefused(true);
      return;
    }
    const parts: Blob[] = [];
    const next = new MediaRecorder(stream);
    next.addEventListener("dataavailable", ({ data }) => parts.push(data));
    next.addEventListener("stop", () => {
      for (const track of stream.getTracks()) track.stop();
      const [type = "audio/webm"] = next.mimeType.split(";");
      keep(new File(parts, `singing.${type.split("/")[1]}`, { type }));
      setRecording(false);
    });
    recorder.current = next;
    next.start();
    setRefused(false);
    setRecording(true);
  };

  return (
    <div className="grid gap-5">
      {preview ? (
        <div className="grid gap-3">
          {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- It was sung a moment ago. */}
          <audio src={preview} controls className="w-full" />
          <button type="button" className="button-quiet" onClick={() => keep(null)}>
            Sing it again
          </button>
        </div>
      ) : (
        <div>
          <button
            type="button"
            className="button w-full"
            onClick={() => (recording ? recorder.current?.stop() : void begin())}
          >
            {recording ? "Stop, that was it" : "Record now"}
          </button>
          {recording && <output className="mt-2 block">I am listening. Sing!</output>}
          <Problem>
            {refused &&
              "Your browser doesn’t let me use the microphone. Allow it, or choose a recording below."}
          </Problem>
        </div>
      )}
      <label className={preview ? "hidden" : "block"}>
        <span className="font-semibold">Or choose a recording that you have</span>
        <input {...field} ref={input} className="file:button-quiet mt-1 block w-full file:mr-3" />
        <span className="text-leaf">Up to 20 MB, about ten minutes of sound.</span>
      </label>
    </div>
  );
}
