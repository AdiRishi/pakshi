import { NumberField, SelectField, type useForm, useFormat } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { Chosen } from "../orders/counts.tsx";
import type { Packing } from "./data.ts";
import type { UsualBox } from "./pretended.ts";
import type { Box } from "./prices.ts";
import { words } from "./words.ts";

/** Another size than the usual ones. */
const other = "other";

interface BoxValues {
  /** The ID of a usual one, or `other`. */
  box: string | null;
  length: number | null;
  width: number | null;
  height: number | null;
}
/** What somebody says of a parcel before it is booked. */
export interface Values extends BoxValues {
  counts: Chosen;
  /** `undefined` until somebody types it. Then it is what the things and the box weigh. */
  grams: number | null | undefined;
  /** The `key` of one, or `null` for the one that this shop mostly takes. */
  offer: string | null;
}
const sides = ["length", "width", "height"] as const;

/** The one of the last parcel, or else the first of the usual ones. */
export function firstBox(boxes: readonly UsualBox[], last: Packing["box"]): BoxValues {
  const same = boxes.find((box) => sides.every((side) => box[side] === last?.[side]));
  const { length = null, width = null, height = null } = last ?? {};
  return { box: (same ?? boxes[0])?.id ?? other, length, width, height };
}

export function boxOf(
  { box, length, width, height }: BoxValues,
  boxes: readonly UsualBox[],
): Box | null {
  const usual = boxes.find(({ id }) => id === box);
  if (usual) return { length: usual.length, width: usual.width, height: usual.height };
  return length && width && height ? { length, width, height } : null;
}

/** Gives a function that writes the size of a box, such as "30 × 20 × 10 cm". */
function useSizeText() {
  const { number } = useFormat();
  return (box: Box) => `${sides.map((side) => number(box[side])).join(" × ")} cm`;
}

interface BoxFieldsProps {
  form: ReturnType<typeof useForm<Values>>;
  boxes: readonly UsualBox[];
  /** What somebody typed, or what the things and the box weigh. */
  grams: number | null;
  /** Whether Studio knows what everything in it weighs. */
  isKnown: boolean;
  onType: (isTyping: boolean) => void;
}

/** What a packed parcel weighs, and how big it is. */
export function BoxFields({ form, boxes, grams, isKnown, onType }: BoxFieldsProps) {
  const text = useWords(words);
  const sizeText = useSizeText();
  return (
    <>
      <div className="grid items-start gap-x-4 gap-y-5 sm:grid-cols-2">
        <NumberField
          label={text.weight}
          hint={isKnown ? text.weightKnown : text.weightUnknown}
          min={1}
          // A scanner types the number of a parcel, which is no weight.
          max={1_000_000}
          unit="g"
          {...form.field("grams")}
          value={grams}
          onChange={(typed) => {
            form.change("grams", typed);
            onType(typed !== null);
          }}
          isRequired
        />
        {boxes.length > 0 && (
          <SelectField
            label={text.box}
            choices={[
              ...boxes.map((box) => ({
                value: box.id,
                label: text.boxOf(box.name, sizeText(box)),
              })),
              { value: other, label: text.otherBox },
            ]}
            {...form.field("box")}
          />
        )}
      </div>
      {!boxes.some(({ id }) => id === form.values.box) && (
        <div className="grid grid-cols-3 gap-4">
          {sides.map((side) => (
            <NumberField
              key={side}
              label={text[side]}
              unit="cm"
              min={1}
              decimals={1}
              {...form.field(side)}
              isRequired
            />
          ))}
        </div>
      )}
    </>
  );
}
