import { Button } from "@ui-sdk/react/button";
import { Plus } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";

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
}

export function Pieces({ about, pieces, onPick }: PiecesProps) {
  const { texts } = useUi();
  const id = useId();
  return (
    <fieldset aria-labelledby={id} className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span id={id} className="text-muted-foreground text-xs">
        {texts.form.putIn}
        <span className="sr-only">: {about}</span>
      </span>
      {pieces.map(({ label, text }) => (
        <Button key={text} type="button" data-variant="chip" onClick={() => onPick(text)}>
          <Plus aria-hidden />
          {label}
        </Button>
      ))}
    </fieldset>
  );
}
