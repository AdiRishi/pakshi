import type { Line, Run, Words } from "../fields/lines.ts";
import type { Item } from "../fields/values.ts";
import { chosen, isSame } from "../saving/merge.ts";

const looksOf = ({ isBold, isItalic, href }: Run) => JSON.stringify([isBold, isItalic, href]);

/** Neighbours that look the same are one text, however the editor has cut it. */
const joined = (runs: readonly Run[]) =>
  runs.reduce<readonly Run[]>((all, run) => {
    const last = all.at(-1);
    return last && last.isChanged === run.isChanged && looksOf(last) === looksOf(run)
      ? [...all.slice(0, -1), { ...last, text: last.text + run.text }]
      : [...all, run];
  }, []);

/** The words of a line with how they look. How many spaces stand between two makes no difference. */
function visibleWords(runs: readonly Run[]) {
  const words: [string, string][] = [];
  let space = "";
  for (const run of joined(runs))
    for (const part of run.text.match(/\s+|\S+/gu) ?? []) {
      if (part.trim()) {
        words.push([`${words.length ? space : ""}${part}`, looksOf(run)]);
        space = "";
      } else space = part.includes("\n") || space === "\n" ? "\n" : " ";
    }
  return words;
}

/** Two lines with the same key look the same to whoever reads them. */
function keyOf(line: Line) {
  switch (line.kind) {
    case "words":
      return JSON.stringify([line.as, line.depth, visibleWords(line.runs)]);
    case "rule":
      return "rule";
    case "image":
      return JSON.stringify(["image", line.image?.id, line.image?.alt]);
    case "block":
      return JSON.stringify(["block", line.block, chosen(line.values)]);
  }
}

/** The longest row of keys that both have, as pairs of their places. */
function inBoth(before: readonly string[], now: readonly string[]) {
  const lengths = Array.from({ length: before.length + 1 }, () =>
    Array.from({ length: now.length + 1 }, () => 0),
  );
  const lengthAt = (row: number, column: number) => lengths[row]?.[column] ?? 0;
  for (let row = before.length - 1; row >= 0; row -= 1) {
    const line = lengths[row] ?? [];
    for (let column = now.length - 1; column >= 0; column -= 1)
      line[column] =
        before[row] === now[column]
          ? lengthAt(row + 1, column + 1) + 1
          : Math.max(lengthAt(row + 1, column), lengthAt(row, column + 1));
  }
  const pairs: (readonly [number, number])[] = [];
  for (let row = 0, column = 0; row < before.length && column < now.length;) {
    if (before[row] === now[column]) pairs.push([row++, column++]);
    else if (lengthAt(row + 1, column) >= lengthAt(row, column + 1)) row += 1;
    else column += 1;
  }
  return pairs;
}

export interface Change {
  readonly before: readonly Line[];
  readonly now: readonly Line[];
}

/** The places where two texts look different, without what stands between them. */
export function changesIn(before: readonly Line[], now: readonly Line[]): readonly Change[] {
  const same = inBoth(before.map(keyOf), now.map(keyOf));
  const ends = [...same, [before.length, now.length] as const];
  return ends.flatMap(([row, column], at): readonly Change[] => {
    const [lastRow, lastColumn] = same[at - 1] ?? [-1, -1];
    const change = {
      before: before.slice(lastRow + 1, row),
      now: now.slice(lastColumn + 1, column),
    };
    return change.before.length || change.now.length ? [change] : [];
  });
}

const wordsIn = (runs: readonly Run[]) =>
  runs.flatMap((run) => (run.text.match(/\s+|\S+/gu) ?? []).map((text) => ({ ...run, text })));

/** One line in two versions, with the words marked that aren't in both. */
export function markWords(before: Words, now: Words): readonly [Words, Words] {
  const [old, own] = [wordsIn(before.runs), wordsIn(now.runs)];
  const isEqual = (one: Run | undefined, other: Run | undefined) =>
    one !== undefined &&
    other !== undefined &&
    one.text === other.text &&
    looksOf(one) === looksOf(other);
  const most = Math.min(old.length, own.length);
  let first = 0;
  while (first < most && isEqual(old[first], own[first])) first += 1;
  let last = 0;
  while (last < most - first && isEqual(old.at(-1 - last), own.at(-1 - last))) last += 1;
  const mark = (line: Words, words: readonly Run[]): Words => ({
    ...line,
    runs: joined(
      words.map((run, at) =>
        at >= first && at < words.length - last ? { ...run, isChanged: true } : run,
      ),
    ),
  });
  return [mark(before, old), mark(now, own)];
}

export interface ItemChange {
  readonly kind: "new" | "gone" | "moved" | "changed";
  readonly before?: Item;
  readonly now?: Item;
  /** Its places in the list, from 1. */
  readonly places: readonly [number, number];
}

/** What happened to each entry of a list. One can have moved and be different too. */
export function itemChanges(before: readonly Item[], now: readonly Item[]): readonly ItemChange[] {
  const idsOf = (items: readonly Item[], others: readonly Item[]) =>
    items.filter(({ id }) => others.some((one) => one.id === id)).map(({ id }) => id);
  const kept = idsOf(before, now);
  const stayed = new Set(inBoth(kept, idsOf(now, before)).map(([row]) => kept[row]));
  const placeIn = (items: readonly Item[], id: string) =>
    items.findIndex((one) => one.id === id) + 1;
  return [
    ...now.flatMap((item): readonly ItemChange[] => {
      const old = before.find(({ id }) => id === item.id);
      const places = [placeIn(before, item.id), placeIn(now, item.id)] as const;
      if (!old) return [{ kind: "new", now: item, places }];
      const both = { before: old, now: item, places };
      if (!stayed.has(item.id)) return [{ kind: "moved", ...both }];
      return isSame(old, item) ? [] : [{ kind: "changed", ...both }];
    }),
    ...before.flatMap((item): readonly ItemChange[] =>
      now.some(({ id }) => id === item.id)
        ? []
        : [{ kind: "gone", before: item, places: [placeIn(before, item.id), 0] }],
    ),
  ];
}
