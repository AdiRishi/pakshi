import { Button, GroupField, NumberField, TextField, type FormField } from "@repo/ui";
import { Plus, X } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { words } from "./courier-words.ts";

/** One that somebody fills in. */
export interface BoxRow {
  readonly id: string;
  readonly name: string;
  readonly length: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly grams: number | null;
}
export const sides = ["length", "width", "height"] as const;

interface BoxesFieldProps {
  field: FormField<readonly BoxRow[]>;
  /** What is wrong with a part of one, such as "0.length". */
  mistakeAt: (path: string) => string | undefined;
}

/** The boxes that a shop mostly packs in. */
export function BoxesField({ field, mistakeAt }: BoxesFieldProps) {
  const text = useWords(words);
  const { value: boxes, onChange, error, onTakeTheirs } = field;
  const change = (id: string, part: Partial<BoxRow>) =>
    onChange(boxes.map((box) => (box.id === id ? { ...box, ...part } : box)));
  const add = () =>
    onChange([
      ...boxes,
      { id: crypto.randomUUID(), name: "", length: null, width: null, height: null, grams: null },
    ]);
  return (
    <GroupField label={text.usual} error={error} onTakeTheirs={onTakeTheirs}>
      {boxes.length > 0 && (
        <ul className="border-border divide-border divide-y border-y">
          {boxes.map((box, index) => (
            <li key={box.id} className="grid gap-4 py-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <TextField
                    label={text.boxName}
                    hint={index === 0 ? text.boxNameHint : undefined}
                    value={box.name}
                    onChange={(name) => change(box.id, { name })}
                    error={mistakeAt(`${index}.name`)}
                    isRequired
                  />
                </div>
                <div className="mt-6">
                  <Button
                    label={text.removeBox}
                    about={box.name || String(index + 1)}
                    variant="quiet"
                    isIconOnly
                    icon={<X aria-hidden />}
                    onAction={() => onChange(boxes.filter(({ id }) => id !== box.id))}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {sides.map((side) => (
                  <NumberField
                    key={side}
                    label={text[side]}
                    unit="cm"
                    min={1}
                    decimals={1}
                    value={box[side]}
                    onChange={(next) => change(box.id, { [side]: next })}
                    error={mistakeAt(`${index}.${side}`)}
                    isRequired
                  />
                ))}
                <NumberField
                  label={text.empty}
                  unit="g"
                  min={0}
                  value={box.grams}
                  onChange={(grams) => change(box.id, { grams })}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2">
        <Button label={text.addBox} icon={<Plus aria-hidden />} onAction={add} />
      </div>
    </GroupField>
  );
}
