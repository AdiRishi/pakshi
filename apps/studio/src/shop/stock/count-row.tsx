import { ArrowRight, Infinity as Endless } from "lucide-react";
import { useId } from "react";

import { useWords } from "../../i18n/words.ts";
import type { Stock } from "../data.ts";
import { words } from "./count-words.ts";
import { CountInput, CountMenu, useCount } from "./count.tsx";
import type { Counting } from "./use-counting.ts";

interface CountRowProps {
  /** Such as "S, Moss". */
  name: string;
  stock: Stock;
  counting: Counting;
}

/** A variant with its number, in a list of them. */
export function CountRow({ name, stock, counting }: CountRowProps) {
  const labels = useWords(words);
  const id = useId();
  const { text, from, isChanged, problem, notes } = useCount({ stock, counting });
  const hasNote = problem !== undefined || notes.length > 0;
  return (
    <li className="flex items-center gap-x-3 py-1.5 pl-2">
      <div className="min-w-0 flex-1">
        <label htmlFor={text === null ? undefined : id} className="wrap-anywhere">
          {name}
        </label>
        {hasNote && (
          <p id={`${id}-note`} className="text-muted-foreground text-sm text-pretty">
            {problem && <span className="text-danger block">{problem}</span>}
            {notes.join(" ")}
          </p>
        )}
      </div>
      {isChanged && stock.isCounted && (
        <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-sm">
          <span className="sr-only">{labels.was} </span>
          {from ?? <Endless aria-label={labels.endless} className="size-4" />}
          <ArrowRight aria-hidden className="size-3.5" />
        </span>
      )}
      {text === null ? (
        <span className="text-muted-foreground flex h-11 shrink-0 items-center text-sm lg:h-9">
          {labels.endless}
        </span>
      ) : (
        <CountInput
          {...{ id, text, stock, counting }}
          isInvalid={problem !== undefined}
          describedBy={hasNote ? `${id}-note` : undefined}
        />
      )}
      <CountMenu {...{ name, stock, counting }} isEndless={text === null} />
    </li>
  );
}
