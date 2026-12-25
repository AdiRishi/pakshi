import { normalPath } from "@repo/data/contract/importing";
import type { StaffClient } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { ask } from "./ask.ts";
import type { Converted, Target } from "./convert.ts";
import type { ImportFile } from "./files.ts";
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

/** Two files that want the same address. */
function findDoubles({ fields }: Target, all: readonly Converted[]) {
  const slugs = Object.entries(fields).flatMap(([name, { kind }]) =>
    kind === "slug" ? [name] : [],
  );
  const owners = new Map<string, string>();
  return all.flatMap(({ file, entry }) => {
    const wanted = entry.languages.flatMap(({ language, values, oldPaths }) => [
      ...slugs.flatMap((slug) => {
        const value = values[slug];
        return Predicate.isString(value)
          ? [{ key: JSON.stringify([slug, language, value]), what: `the ${slug} "${value}"` }]
          : [];
      }),
      ...oldPaths.map((path) => ({ key: normalPath(path), what: `the old address ${path}` })),
    ]);
    return wanted.flatMap(({ key, what }): readonly Mistake[] => {
      const owner = owners.get(key) ?? file;
      owners.set(key, owner);
      return owner === file ? [] : [{ file, text: `${owner} has ${what} as well.` }];
    });
  });
}

/** What is in one question to the Runtime, so that none gets too large. */
const atOnce = 20;

/** Finds everything that is wrong before anything is changed, with the rules of the live site. */
export const checkAll = Effect.fnUntraced(function* (
  staff: StaffClient,
  target: Target,
  all: readonly Converted[],
  files: ReadonlyMap<string, ImportFile>,
  publish: boolean,
) {
  const { collection } = target;
  const arriving = new Set(all.map(({ entry }) => entry.id));
  const starts = Array.from({ length: Math.ceil(all.length / atOnce) }, (_, n) => n * atOnce);
  const found = yield* Effect.forEach(
    starts,
    Effect.fnUntraced(function* (start) {
      const some = all.slice(start, start + atOnce);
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
      return some.flatMap(({ file, mistakes, references }, index): readonly Mistake[] => {
        const { problems = [], missing = [] } = answers[index] ?? {};
        // A value that is wrong was left out, and would be reported as missing as well.
        const isKnown = (line: string) =>
          mistakes.some(({ field }) => RegExp(`^(?:In \\S+: )?${field}[ .]`, "u").test(line));
        const nowhere = references.filter(
          ({ to, id }) =>
            missing.some((one) => one.to === to && one.id === id) &&
            !(to === collection && arriving.has(id)),
        );
        return [
          ...mistakes,
          ...problems
            .map((line) => line.replace(`${collection}.`, ""))
            .filter((line) => !isKnown(line))
            .map((text) => ({ file, text })),
          ...nowhere.map((reference) => ({
            file,
            text: `${reference.path} names "${reference.name}", which isn't in ${reference.to}. Import ${reference.to} first.`,
          })),
        ];
      });
    }),
    { concurrency: 4 },
  );
  return [...found.flat(), ...findDoubles(target, all)];
});

export const refuseMistakes = Effect.fnUntraced(function* (mistakes: readonly Mistake[]) {
  if (mistakes.length)
    return yield* new MistakesFound({
      mistakes: mistakes
        .map(({ file, text }) => `${file}: ${text}`)
        .toSorted((one, other) => one.localeCompare(other, "en", { numeric: true })),
    });
});
