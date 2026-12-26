import type { StoredFile } from "@repo/definition/wire";
import { useState } from "react";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

export const isRecording = ({ type }: StoredFile) => /^(?:audio|video)\//u.test(type);

interface PlayerProps {
  file: StoredFile;
  /** What it is, for somebody who doesn't see the page. */
  label: string;
  autoPlay?: boolean;
}

/** Plays a recording or a video with the controls of the browser. Give it the file's ID as its key. */
export function Player({ file: { url, type }, label, autoPlay = false }: PlayerProps) {
  const text = useWords(words);
  // The address changes whenever Studio reads the page again, and that would stop it in the middle.
  const [source, setSource] = useState(url);
  const [failed, setFailed] = useState<string>();
  if (failed === url)
    return <p className="text-muted-foreground text-pretty">{text.files.cantPlay}</p>;
  const isVideo = type.startsWith("video/");
  const Media = isVideo ? "video" : "audio";
  return (
    <Media
      src={source}
      controls
      playsInline
      autoPlay={autoPlay}
      preload="metadata"
      aria-label={label}
      // The address works for an hour. By then there is a newer one, if the page was read again.
      onError={() => (source === url ? setFailed(url) : setSource(url))}
      className={isVideo ? "max-h-72 max-w-full rounded-lg" : "h-11 w-full max-w-[28rem]"}
    />
  );
}
