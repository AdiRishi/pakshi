import { oldPathOf } from "@repo/definition/values";
import type { StaffClient } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { ask } from "./ask.ts";
import type { Converted, Target } from "./convert.ts";
import { isPrivateName } from "./entry-id.ts";
import type { ImportFile } from "./files.ts";
import { inGroups } from "./groups.ts";
import type { Mistake } from "./read-folder.ts";
import type { NamedReference } from "./values.ts";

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
      return some.map((converted, index) => {
        const { file, mistakes, references } = converted;
        const { problems = [], remarks = [], missing = [], isSame = false } = answers[index] ?? {};
        // A value that is wrong was left out, and would be reported as missing as well.
        const known = new Set(mistakes.map(({ field }) => field));
        return {
          converted,
          remarks,
          isSame,
          mistakes: problems
            .filter(({ field }) => field === null || !known.has(field))
            .map(({ text }) => ({ file, text })),
          nowhere: references
            .filter(
              ({ to, id }) =>
                missing.some((one) => one.to === to && one.id === id) &&
                !(to === collection && arriving.has(id)),
            )
            .map((reference) => ({ ...reference, file })),
        };
      });
    }),
    { concurrency: 4 },
  );
  const checked = found.flat();
  return {
    mistakes: [
      ...together(collection, [
        ...all.flatMap(({ mistakes }): readonly Mistake[] => mistakes),
        ...checked.flatMap(({ mistakes }) => mistakes),
        ...findDoubles(target, all),
      ]),
      ...sayNowhere(
        collection,
        checked.flatMap(({ nowhere }) => nowhere),
      ),
    ],
    /** What stays as staff have it. It stops nothing. */
    remarks: checked.flatMap(({ remarks }) => remarks),
    /** Those that change nothing, although their file is different. */
    same: new Set(checked.flatMap(({ isSame, converted }) => (isSame ? [converted] : []))),
  };
});

/** More of the same than this is said once. */
const mostAlone = 10;
const mostNamed = 3;
const firstOf = (some: readonly { readonly file: string }[]) =>
  `The first are ${some
    .slice(0, mostNamed)
    .map(({ file }) => file)
    .join(", ")}.`;

/** Says a mistake once that many rows or files have, such as a column that is missing. */
const together = (collection: string, mistakes: readonly Mistake[]): readonly Mistake[] =>
  [...Map.groupBy(mistakes, ({ text }) => text)].flatMap(([text, some]) =>
    some.length > mostAlone
      ? [{ file: collection, text: `${text} That is so ${some.length} times. ${firstOf(some)}` }]
      : some,
  );

const describeReference = (name: string) => (isPrivateName(name) ? "a private ID" : `"${name}"`);

const referenceAdvice = (to: string) =>
  `Import ${to} first. For a row with a multi-column key, use its explicit "id" value or its saved record ID.`;

/** What rows or files name and nobody has imported yet. */
const sayNowhere = (
  collection: string,
  nowhere: readonly (NamedReference & { readonly file: string })[],
): readonly Mistake[] =>
  [...Map.groupBy(nowhere, ({ to, path }) => JSON.stringify([to, path])).values()].flatMap(
    (some) => {
      const [first] = some;
      if (!first || some.length <= mostAlone)
        return some.map(({ file, path, to, name }) => ({
          file,
          text: `${path} names ${describeReference(name)}, which isn't in ${to}. ${referenceAdvice(to)}`,
        }));
      const { path, to } = first;
      const names = [...new Set(some.map(({ name }) => describeReference(name)))];
      const others = names.length - mostNamed;
      const named =
        names.slice(0, mostNamed).join(", ") + (others > 0 ? ` and ${others} others` : "");
      return [
        {
          file: collection,
          text: `${path} names what isn't in ${to}: ${named}. That is so ${some.length} times. ${firstOf(some)} ${referenceAdvice(to)}`,
        },
      ];
    },
  );

export const refuseMistakes = Effect.fnUntraced(function* (mistakes: readonly Mistake[]) {
  if (mistakes.length)
    return yield* new MistakesFound({
      mistakes: mistakes
        .map(({ file, text }) => `${file}: ${text}`)
        .toSorted((one, other) => one.localeCompare(other, "en", { numeric: true })),
    });
});
