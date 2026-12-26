import { Button, MediaPicker, useUi } from "@repo/ui";
import { Images } from "lucide-react";
import { useState } from "react";

import type { Question } from "../api.ts";
import { searchLibrary, type Medium } from "./data.ts";

interface FromLibraryProps {
  kind: Question<"media.list">["kind"];
  /** Leaves out what the field wouldn't take. */
  fits?: (medium: Medium) => boolean;
  onPick: (medium: Medium) => void;
}

/** Puts something on a page that the website has already. */
export function FromLibrary({ kind, fits, onPick }: FromLibraryProps) {
  const { texts } = useUi();
  const [isOpen, setIsOpen] = useState(false);
  const [found] = useState(() => new Map<string, Medium>());
  const [search] = useState(() =>
    searchLibrary(kind, (media) => media.forEach((one) => found.set(one.id, one)), fits),
  );
  return (
    <>
      <Button
        label={texts.media.library}
        icon={<Images aria-hidden />}
        onAction={() => setIsOpen(true)}
      />
      <MediaPicker
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        search={search}
        room={1}
        onPick={([picked]) => {
          const medium = picked && found.get(picked.id);
          if (medium) onPick(medium);
        }}
      />
    </>
  );
}
