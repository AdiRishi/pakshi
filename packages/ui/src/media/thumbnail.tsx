import { FileText, Film, Music } from "lucide-react";

import type { Medium } from "./medium.ts";

const icons = {
  video: <Film aria-hidden />,
  audio: <Music aria-hidden />,
  document: <FileText aria-hidden />,
};

/** A small picture of a file, or a sign for what it is. Its name stands beside it. */
export const Thumbnail = ({ medium: { kind, url, alt } }: { medium: Medium }) =>
  kind === "image" ? (
    <img
      src={url}
      alt={alt ?? ""}
      loading="lazy"
      className="bg-muted aspect-square w-full object-cover"
    />
  ) : (
    <span className="bg-muted text-muted-foreground flex aspect-square w-full items-center justify-center [&>svg]:size-5">
      {icons[kind]}
    </span>
  );
