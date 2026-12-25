import { useRef, useState } from "react";

import { Problem } from "./forms";

/** Records in the browser, so that nobody has to look for a file on their phone. */
export function Recorder({
  recorded,
  onRecorded,
}: {
  recorded: boolean;
  onRecorded: (file: File | undefined) => void;
}) {
  const recorder = useRef<MediaRecorder>(null);
  const [recording, setRecording] = useState(false);
  const [refused, setRefused] = useState(false);
  const [preview, setPreview] = useState<string>();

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
      const file = new File(parts, `singing.${type.split("/")[1]}`, { type });
      setPreview(URL.createObjectURL(file));
      onRecorded(file);
      setRecording(false);
    });
    recorder.current = next;
    next.start();
    setRefused(false);
    setRecording(true);
  };

  if (recorded)
    return (
      <div className="grid gap-3">
        {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- It was sung a moment ago. */}
        <audio src={preview} controls className="w-full" />
        <button type="button" className="button-quiet" onClick={() => onRecorded(undefined)}>
          Sing it again
        </button>
      </div>
    );
  return (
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
  );
}
