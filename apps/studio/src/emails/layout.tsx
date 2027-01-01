import { Segments } from "@repo/ui";
import clsx from "clsx";
import type { ReactNode } from "react";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

export type Side = "edit" | "preview";

interface EmailLayoutProps {
  side: Side;
  onSide: (side: Side) => void;
  isFixed?: boolean;
  children: ReactNode;
  preview: ReactNode;
}

export function EmailLayout({
  side,
  onSide,
  isFixed = false,
  children,
  preview,
}: EmailLayoutProps) {
  const text = useWords(words);
  return (
    <>
      {!isFixed && (
        <div className="bg-canvas sticky top-(--frame-top) z-10 -my-2 grid py-2 xl:hidden">
          <Segments
            label={text.sides}
            choices={[
              { value: "edit", label: text.edit },
              { value: "preview", label: text.preview },
            ]}
            value={side}
            onChange={onSide}
          />
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className={clsx("grid gap-4", !isFixed && side === "preview" && "max-xl:hidden")}>
          {children}
        </div>
        <div className={clsx("xl:sticky xl:top-4", !isFixed && side === "edit" && "max-xl:hidden")}>
          {preview}
        </div>
      </div>
    </>
  );
}
