import { oldPathOf } from "@repo/definition/values";
import type { StaffClient } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { ask } from "./ask.ts";
import type { Converted, Target } from "./convert.ts";
import type { ImportFile } from "./files.ts";
import { inGroups } from "./groups.ts";
import type { Mistake } from "./read-folder.ts";

export class MistakesFound extends Schema.TaggedError<
  MistakesFound,
  { readonly brand: unique symbol }
>("@pakshi/cli/MistakesFound")("MistakesFound", { mistakes: Schema.Array(Schema.String) }) {
  override get message() {
    const { length } = this.mistakes;
    const those = length === 1 ? "this mistake" : `these ${length} mistakes`;
    return `Nothing was imported. Correct ${those} and run the command again:\n${this.mistakes.join("\n")}`;
  }
}

export const slugsOf = ({ fields }: Target) =>
  Object.entries(fields).flatMap(([name, { kind }]) => (kind === "slug" ? [name] : []));

/** Two files that want the same address. */
function findDoubles(target: Target, all: readonly Converted[]) {
  const slugs = slugsOf(target);
  const owners = new Map<string, string>();
  return all.flatMap(({ file, entry }) => {
    const wanted = entry.languages.flatMap(({ language, values, oldPaths }) => [
      ...slugs.flatMap((slug) => {
        const value = values[slug];
        return Predicate.isString(value)
          ? [{ key: JSON.stringify([slug, language, value]), what: `the ${slug} "${value}"` }]
          : [];
      }),
      ...oldPaths.map((path) => ({ key: oldPathOf(path), what: `the old address ${path}` })),
    ]);
    return wanted.flatMap(({ key, what }): readonly Mistake[] => {
      const owner = owners.get(key) ?? file;
      owners.set(key, owner);
      return owner === file ? [] : [{ file, text: `${owner} has ${what} as well.` }];
    });
  });
}

/** Finds what the rules of the live site say against some entries, before anything is changed. */
export const checkAll = Effect.fnUntraced(function* (
  staff: StaffClient,
  target: Target,
  all: readonly Converted[],
  /** Those that this import changes. The site has the others as they are. */
  toCheck: ReadonlySet<Converted>,
  files: ReadonlyMap<string, ImportFile>,
  publish: boolean,
) {
  const { collection } = target;
  const arriving = new Set(all.map(({ entry }) => entry.id));
  const found = yield* Effect.forEach(
    inGroups([...toCheck], ({ entry }) => entry),
    Effect.fnUntraced(function* (some) {
      const named = new Set(some.flatMap(({ files: used }) => used.map(({ file }) => file)));
      const answers = yield* ask(() =>
        staff.call("import.check", {
          collection,
          entries: some.map(({ entry }) => entry),
          files: [...named].flatMap((id) => {
            const file = files.get(id);
            if (!file) return [];
            const { type, bytes, width, height } = file;
            return [{ id, type, bytes, width, height }];
          }),
          publish,
        }),
      );
      return some.map(({ file, mistakes, references }, index) => {
        const { problems = [], remarks = [], missing = [] } = answers[index] ?? {};
        // A value that is wrong was left out, and would be reported as missing as well.
        const known = new Set(mistakes.map(({ field }) => field));
        const nowhere = references.filter(
          ({ to, id }) =>
            missing.some((one) => one.to === to && one.id === id) &&
            !(to === collection && arriving.has(id)),
        );
        return {
          remarks,
          mistakes: [
            ...problems
              .filter(({ field }) => field === null || !known.has(field))
              .map(({ text }) => ({ file, text: text.replace(`${collection}.`, "") })),
            ...nowhere.map((reference) => ({
              file,
              text: `${reference.path} names "${reference.name}", which isn't in ${reference.to}. Import ${reference.to} first.`,
            })),
          ],
        };
      });
    }),
    { concurrency: 4 },
  );
  const checked = found.flat();
  return {
    mistakes: [
      ...all.flatMap(({ mistakes }): readonly Mistake[] => mistakes),
      ...checked.flatMap(({ mistakes }) => mistakes),
      ...findDoubles(target, all),
    ],
    /** What stays as staff have it. It stops nothing. */
    remarks: checked.flatMap(({ remarks }) => remarks),
  };
});

export const refuseMistakes = Effect.fnUntraced(function* (mistakes: readonly Mistake[]) {
  if (mistakes.length)
    return yield* new MistakesFound({
      mistakes: mistakes
        .map(({ file, text }) => `${file}: ${text}`)
        .toSorted((one, other) => one.localeCompare(other, "en", { numeric: true })),
    });
});
