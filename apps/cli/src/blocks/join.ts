import { diff3Merge } from "node-diff3";

import { versionIn, withoutFirstLine } from "./first-line.ts";

const marks = { ours: "<<<<<<< yours", between: "=======", theirs: ">>>>>>> pakshi" };

/** Whether somebody still has to decide a place where two sides changed the same lines, also for Git. */
export const isMarked = (text: string) => /^(?:<{7}|>{7})(?: |$)/mu.test(text);

/** Joins what the site changed in a file with what is new in it. `clashes` counts the marked places. */
export function join({
  mine,
  original,
  today,
}: {
  readonly mine: string;
  readonly original: string;
  readonly today: string;
}) {
  // Git can give the files of a site other line endings on Windows.
  const end = mine.includes("\r\n") ? "\r\n" : "\n";
  const lines = (text: string) => text.split(/\r?\n/u);
  // The first line changes each time, and would clash with whatever the site wrote right below it.
  const [ours, base, theirs] = [mine, original, today].map((text) => lines(withoutFirstLine(text)));
  const regions = diff3Merge(ours ?? [], base ?? [], theirs ?? []);
  const joined = regions.flatMap(({ ok, conflict }) =>
    conflict ? [marks.ours, ...conflict.a, marks.between, ...conflict.b, marks.theirs] : ok,
  );
  const head = versionIn(mine) === null ? [] : lines(today).slice(0, 1);
  return {
    text: [...head, ...joined].join(end),
    clashes: regions.filter(({ conflict }) => conflict).length,
  };
}
