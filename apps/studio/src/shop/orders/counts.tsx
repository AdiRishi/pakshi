import { nameOfThing } from "@repo/definition/values";
import { NumberField } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { Order } from "../data.ts";
import { words } from "./words.ts";

type Line = Order["lines"][number];

/** How many pieces somebody chose of each line, by its ID. */
export type Chosen = Readonly<Record<string, number>>;

export type Items = readonly { readonly line: string; readonly quantity: number }[];

/** The lines that somebody chose something of, as the operations take them. */
export const chosenOf = (lines: readonly Line[], counts: Chosen): Items =>
  lines.flatMap(({ id: line }) => {
    const quantity = counts[line] ?? 0;
    return quantity > 0 ? [{ line, quantity }] : [];
  });

interface CountsProps {
  lines: readonly Line[];
  /** How many there are to choose of a line. */
  mostOf: (line: Line) => number;
  counts: Chosen;
  onChange: (counts: Chosen) => void;
  /** Why this can't be all. */
  error: string | undefined;
}

/** Chooses how many of each thing in an order something is about. */
export function Counts({ lines, mostOf, counts, onChange, error }: CountsProps) {
  const text = useWords(words);
  return (
    <div className="grid gap-3">
      {lines.map((line) => (
        <NumberField
          key={line.id}
          label={nameOfThing(line)}
          hasSteps
          min={0}
          max={mostOf(line)}
          unit={text.howMany(mostOf(line))}
          value={counts[line.id] ?? 0}
          onChange={(count) => onChange({ ...counts, [line.id]: count ?? 0 })}
        />
      ))}
      {error !== undefined && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
