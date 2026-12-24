import { imageTypes } from "@repo/fields/site";
import { FilePlus } from "lucide-react";
import { useRef, useState, type ComponentProps, type DragEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";

/**
 * Safari turns a HEIC photo into a JPEG if the site does not ask for HEIC. Other browsers would
 * hide the photo without a word, so there staff can choose it and read what to do.
 */
function choosable(accept: readonly string[]) {
  const types = accept.join(",");
  const photos = accept.some((type) => imageTypes.some((known) => known === type));
  return photos && !navigator.vendor.startsWith("Apple") ? types + ",.heic,.heif" : types;
}

interface ChooseFilesProps {
  variant?: ComponentProps<typeof Button>["variant"];
  disabled?: boolean;
  /** Types as in HTML. Without them, any file. */
  accept?: readonly string[] | undefined;
  onFiles: (files: File[]) => void;
  children: ReactNode;
}

export function ChooseFiles({
  variant = "secondary",
  disabled = false,
  accept,
  onFiles,
  children,
}: ChooseFilesProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant={variant}
        disabled={disabled}
        icon={<FilePlus aria-hidden />}
        onClick={() => input.current?.click()}
      >
        {children}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={accept && choosable(accept)}
        onChange={({ target }) => {
          const files = [...(target.files ?? [])];
          // Choosing the same file again must count as a change.
          target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

/** Takes files dropped anywhere on the element that receives the handlers. */
export function useFileDrop(enabled: boolean, onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false);
  const carriesFiles = ({ dataTransfer }: DragEvent) => dataTransfer.types.includes("Files");
  return {
    over: enabled && over,
    handlers: enabled
      ? {
          onDragOver(event: DragEvent) {
            if (!carriesFiles(event)) return;
            event.preventDefault();
            setOver(true);
          },
          onDragLeave(event: DragEvent) {
            const { currentTarget, relatedTarget } = event;
            if (!(relatedTarget instanceof Node && currentTarget.contains(relatedTarget))) {
              setOver(false);
            }
          },
          onDrop(event: DragEvent) {
            if (!carriesFiles(event)) return;
            event.preventDefault();
            setOver(false);
            const files = [...event.dataTransfer.files];
            if (files.length) onFiles(files);
          },
        }
      : {},
  };
}

export function DropHint() {
  const { t } = useTranslation();
  return (
    <div className="bg-mint-wash/90 border-mint-ink pointer-events-none absolute inset-3 z-10 grid place-items-center rounded-xl border-2 border-dashed">
      <p className="text-mint-ink text-lg font-semibold">{t("images.drop")}</p>
    </div>
  );
}
