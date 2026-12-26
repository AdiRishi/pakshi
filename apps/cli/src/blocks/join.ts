import { diff3Merge } from "node-diff3";

const marks = { ours: "<<<<<<< yours", between: "=======", theirs: ">>>>>>> pakshi" };

/** Whether somebody still has to decide a place where both sides changed the same lines. */
export const isMarked = (text: string) =>
  text.split(/\r?\n/u).some((line) => line === marks.ours || line === marks.theirs);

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
  const regions = diff3Merge(lines(mine), lines(original), lines(today));
  const joined = regions.flatMap(({ ok, conflict }) =>
    conflict ? [marks.ours, ...conflict.a, marks.between, ...conflict.b, marks.theirs] : ok,
  );
  return { text: joined.join(end), clashes: regions.filter(({ conflict }) => conflict).length };
}
