import { Button, MediaPicker, useUi } from "@repo/ui";
import { Images } from "lucide-react";
import { useState } from "react";

import { searchLibrary, type Medium, type Wanted } from "./data.ts";

interface FromLibraryProps {
  wanted: Wanted;
  onPick: (medium: Medium) => void;
}

/** Puts something on a page that the website has already. */
export function FromLibrary({ wanted, onPick }: FromLibraryProps) {
  const { texts } = useUi();
  const [isOpen, setIsOpen] = useState(false);
  const [found] = useState(() => new Map<string, Medium>());
  const [search] = useState(() =>
    searchLibrary(wanted, (media) => media.forEach((one) => found.set(one.id, one))),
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
