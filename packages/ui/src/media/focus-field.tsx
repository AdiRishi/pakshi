import type { KeyboardEvent, MouseEvent } from "react";

import { useUi } from "../app/context.ts";
import { Field, frameOf, type FieldProps } from "../form/field.tsx";

/** A place in a picture, from 0 to 1, from the left and the top. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

interface FocusFieldProps extends FieldProps<Point> {
  url: string;
}

const step = 0.05;
const moves = new Map<string, Point>([
  ["ArrowLeft", { x: -step, y: 0 }],
  ["ArrowRight", { x: step, y: 0 }],
  ["ArrowUp", { x: 0, y: -step }],
  ["ArrowDown", { x: 0, y: step }],
]);
const inside = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;

/** The point of a picture that stays in view where a page cuts it, and how three cuts look then. */
export function FocusField({ url, ...field }: FocusFieldProps) {
  const { texts } = useUi();
  const { value, onChange, isDisabled = false } = field;
  const [left, top] = [Math.round(value.x * 100), Math.round(value.y * 100)];

  function point(event: MouseEvent<HTMLButtonElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    onChange({
      x: inside((event.clientX - box.left) / box.width),
      y: inside((event.clientY - box.top) / box.height),
    });
  }
  function move(event: KeyboardEvent) {
    const by = moves.get(event.key);
    if (!by) return;
    event.preventDefault();
    onChange({ x: inside(value.x + by.x), y: inside(value.y + by.y) });
  }

  return (
    <Field {...frameOf(field)}>
      <button
        type="button"
        disabled={isDisabled}
        aria-label={texts.media.focusAt(field.label, left, top)}
        className="focus-visible:outline-ring relative w-fit max-w-full cursor-crosshair touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2"
        onPointerDown={(event) => {
          // A finger can be about to scroll the page. It sets the point with a tap.
          if (event.pointerType === "touch") return;
          event.currentTarget.setPointerCapture(event.pointerId);
          point(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) point(event);
        }}
        onClick={(event) => {
          // A key that presses the button has no place in the picture.
          if (event.detail > 0) point(event);
        }}
        onKeyDown={move}
      >
        <img src={url} alt="" draggable={false} className="bg-muted max-h-112 max-w-full" />
        <span
          aria-hidden
          className="pointer-events-none absolute size-6 -translate-1/2 rounded-full border-2 border-white bg-black/30 shadow-[0_0_0_2px_black]"
          style={{ left: `${left}%`, top: `${top}%` }}
        />
      </button>
      <div aria-hidden className="flex flex-wrap items-end gap-3 pt-2">
        {["aspect-[21/9] h-16", "aspect-square h-16", "aspect-[3/4] h-20"].map((cut) => (
          <img
            key={cut}
            src={url}
            alt=""
            className={`bg-muted object-cover ${cut}`}
            style={{ objectPosition: `${left}% ${top}%` }}
          />
        ))}
      </div>
    </Field>
  );
}
