import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Plus } from "lucide-react";
import { useLayoutEffect, useRef, type RefObject } from "react";

import { useUi } from "../app/context.ts";
import type { FormField } from "./use-form.ts";

/** What somebody can put into a text without typing it, such as a value that is filled in later. */
export interface Piece {
  /** What people call it, such as "Number of the order". */
  readonly label: string;
  /** What it puts in, such as "{number}". */
  readonly text: string;
}

/** Puts a text in at the cursor, which then stands behind it. */
export function usePutIn<Control extends HTMLInputElement | HTMLTextAreaElement>({
  value,
  onChange,
}: Pick<FormField<string>, "value" | "onChange">) {
  const control = useRef<Control>(null);
  const cursor = useRef<number>(undefined);
  // The control has the new text by then, so the browser doesn't move the cursor to its end.
  useLayoutEffect(() => {
    if (cursor.current === undefined) return;
    control.current?.focus();
    control.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = undefined;
  }, [value]);

  function putIn(text: string) {
    // A control remembers it after somebody has left it.
    const start = control.current?.selectionStart ?? value.length;
    const end = control.current?.selectionEnd ?? start;
    cursor.current = start + text.length;
    onChange(value.slice(0, start) + text + value.slice(end));
  }
  return { control, putIn };
}

interface PiecesProps {
  /** The label of the field. */
  about: string;
  pieces: readonly Piece[];
  onPick: (text: string) => void;
  /** The field, which has the focus again after somebody has picked. */
  control: RefObject<HTMLElement | null>;
}

/** One button for each field, because the same row of values below every one would hide the fields. */
export function Pieces({ about, pieces, onPick, control }: PiecesProps) {
  const { texts } = useUi();
  const hasPicked = useRef(false);
  return (
    <Menu
      presentation="auto"
      onOpenChange={(isOpen) => {
        if (isOpen) hasPicked.current = false;
      }}
      onAction={(text) => {
        hasPicked.current = true;
        onPick(text);
      }}
    >
      <MenuTrigger
        type="button"
        data-variant="quiet"
        aria-label={texts.form.putInto(about)}
        className="text-muted-foreground -my-1 h-6 shrink-0 gap-1 px-1.5 text-xs"
      >
        <Plus aria-hidden />
        <span>{texts.form.putIn}</span>
      </MenuTrigger>
      <MenuContent align="end" finalFocus={() => (hasPicked.current ? control.current : null)}>
        {pieces.map(({ label, text }) => (
          <MenuItem key={text} value={text}>
            {label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
