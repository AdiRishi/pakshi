import { createHash } from "node:crypto";

import { createStaffClient, type StaffClient } from "@repo/staff-client";
import * as Effect from "effect/Effect";

import { ask, ImportStopped } from "./ask.ts";
import { checkAll, refuseMistakes } from "./check.ts";
import { convertEntry, type Converted, type Target } from "./convert.ts";
import { type ImportFile, lookAtFile, openFile } from "./files.ts";
import { type NamedEntry, readFolder } from "./read-folder.ts";
import { readTable } from "./read-table.ts";
import type { FileField } from "./values.ts";

export interface ImportOptions {
  readonly collection: string;
  readonly folder: string;
  readonly publish: boolean;
  readonly dryRun: boolean;
}

/** `left` is what staff have changed, planned, withdrawn or deleted since the last import. */
type Plan = "new" | "changed" | "same" | "left";

interface ToImport {
  readonly named: NamedEntry;
  readonly converted: Converted;
  /** Another one whenever the entry or one of its files is different. */
  readonly source: string;
  readonly plan: Plan;
  readonly isPublished: boolean;
}

const sourceOf = ({ entry }: NamedEntry, { files }: Converted, found: Found) =>
  createHash("sha256")
    .update(JSON.stringify([entry, files.map(({ file }) => found.get(file)?.hash ?? null)]))
    .digest("hex");

type Found = ReadonlyMap<string, ImportFile>;

/** Looks at the files that the entries name. */
const lookAtFiles = Effect.fnUntraced(function* (
  folder: string,
  target: Target,
  entries: readonly NamedEntry[],
) {
  const names = new Set(
    entries.flatMap((entry) =>
      convertEntry(target, entry, (file) => file).files.map(({ file }) => file),
    ),
  );
  const found = yield* Effect.forEach(
    names,
    (name) => Effect.map(lookAtFile(folder, name), (file) => (file ? [[name, file] as const] : [])),
    { concurrency: 8 },
  );
  return new Map(found.flat());
});

/** The end of a sentence that starts with the name of the file, or `null` if the field takes it. */
function refusalOf(field: FileField, found: ImportFile | undefined) {
  if (!found) return ", which isn't in the folder. Put it there and write its name.";
  if (field.kind === "image") return found.notAPicture === null ? null : `. ${found.notAPicture}`;
  const { types, maxMb = Infinity } = field;
  if (types && !types.includes(found.type))
    return `, which is ${found.type}. The field takes ${types.join(" or ")}.`;
  if (found.bytes > maxMb * 1024 * 1024) return `, which is larger than ${maxMb} MB.`;
  return null;
}

const findOut = (target: Target, entries: readonly NamedEntry[], files: Found) => {
  const known = new Map(target.entries.map((entry) => [entry.id, entry]));
  return entries.map((named): ToImport => {
    const converted = convertEntry(target, named, (file, field, report) => {
      const why = refusalOf(field, files.get(file));
      if (why === null) return file;
      report(`names ${file}${why}`);
      return null;
    });
    const source = sourceOf(named, converted, files);
    const before = known.get(converted.entry.id);
    const plan = !before
      ? "new"
      : before.isStaffs
        ? "left"
        : before.source === source
          ? "same"
          : "changed";
    return { named, converted, source, plan, isPublished: before?.isPublished ?? false };
  });
};

/** Uploads a file when the first entry needs it, and only once. */
const uploader = (staff: StaffClient, files: Found) => {
  const upload = Effect.fnUntraced(function* (name: string, field: FileField) {
    const found = files.get(name);
    if (!found) return yield* Effect.die(new Error(`Nobody checked ${name}.`));
    const file = yield* openFile(found);
    const accepts =
      field.kind === "image"
        ? { image: true, types: null, maxMb: null }
        : { image: false, types: field.types ?? null, maxMb: field.maxMb ?? null };
    const { id } = yield* ask(() => staff.upload(file, { accepts }));
    return id;
  });
  const started = new Map<string, ReturnType<typeof upload>>();
  return Effect.fnUntraced(function* (name: string, field: FileField) {
    const key = `${field.kind} ${name}`;
    const work = started.get(key) ?? (yield* Effect.cached(upload(name, field)));
    started.set(key, work);
    return [key, yield* work] as const;
  });
};

const count = (entries: number) => (entries === 1 ? "1 entry" : `${entries} entries`);

/** What the folder has for this collection: one file for each entry, or a spreadsheet of records. */
const readEntries = Effect.fnUntraced(function* (folder: string, target: Target) {
  if (target.made === "records") return yield* readTable(folder, target);
  const { entries, mistakes } = yield* readFolder(folder);
  const [, second] = entries;
  if (target.made !== "single" || !second) return { entries, mistakes };
  const text = `${target.collection} is a single, which has only one entry. Leave one file in the folder.`;
  return { entries, mistakes: [...mistakes, { file: second.file, text }] };
});

/** Imports a folder into a collection. Nothing changes before all of it is right. */
export const importFolder = Effect.fn("importFolder")(function* (
  { collection, folder, publish, dryRun }: ImportOptions,
  send: (path: string, init: RequestInit) => Promise<Response>,
  report: (step: string) => Effect.Effect<void>,
) {
  const staff = createStaffClient({ send });
  const opened = yield* ask(() => staff.call("import.open", { collection }));
  const target: Target = { ...opened, collection };
  const { entries, mistakes } = yield* readEntries(folder, target);
  yield* report(`Checking ${count(entries.length)}`);
  const files = yield* lookAtFiles(folder, target, entries);
  const all = findOut(target, entries, files);
  yield* refuseMistakes([
    ...mistakes,
    ...(yield* checkAll(
      staff,
      target,
      all.map(({ converted }) => converted),
      files,
      publish,
    )),
  ]);
  const toSave = all.filter(({ plan }) => plan === "new" || plan === "changed");
  const toPublish = all.filter(
    ({ plan, isPublished }) =>
      publish && target.made !== "records" && plan !== "left" && !(plan === "same" && isPublished),
  );
  const left = new Set(all.flatMap((one) => (one.plan === "left" ? [one.converted.name] : [])));

  if (!dryRun) {
    const upload = uploader(staff, files);
    /** Somebody can open Studio while this runs, and what they save there stays. */
    const unlessStaffs = ({ converted: { name, file } }: ToImport, call: () => Promise<null>) =>
      left.has(name)
        ? Effect.void
        : ask(call).pipe(
            Effect.catchTag("ImportRefused", ({ isStaffs, message }) =>
              isStaffs
                ? Effect.sync(() => void left.add(name))
                : new ImportStopped({ reason: `${file} can't be imported. ${message}` }),
            ),
          );
    const step = Effect.fnUntraced(function* (doing: string, done: number, of: number) {
      if (done % 50 === 0)
        yield* report(`${doing} ${done + 1} to ${Math.min(done + 50, of)} of ${of}`);
    });

    yield* Effect.forEach(
      toSave,
      Effect.fnUntraced(function* (one, index) {
        yield* step("Importing", index, toSave.length);
        const { named, converted, source } = one;
        const uploaded = new Map(
          yield* Effect.forEach(converted.files, ({ file, field }) => upload(file, field)),
        );
        const { entry } = convertEntry(
          target,
          named,
          (file, { kind }) => uploaded.get(`${kind} ${file}`) ?? null,
        );
        yield* unlessStaffs(one, () => staff.call("import.save", { collection, entry, source }));
      }),
      { concurrency: 4 },
    );
    // Once all are there, because one can point at another.
    yield* Effect.forEach(
      toPublish,
      Effect.fnUntraced(function* (one, index) {
        yield* step("Publishing", index, toPublish.length);
        const { entry, publishedAt } = one.converted;
        const languages = entry.languages.map(({ language }) => language);
        yield* unlessStaffs(one, () =>
          staff.call("import.publish", { collection, id: entry.id, languages, publishedAt }),
        );
      }),
      { concurrency: 4 },
    );
  }

  const namesOf = (some: readonly ToImport[]) =>
    some.map(({ converted }) => converted.name).filter((name) => !left.has(name));
  return {
    made: target.made,
    new: namesOf(all.filter(({ plan }) => plan === "new")),
    changed: namesOf(all.filter(({ plan }) => plan === "changed")),
    same: namesOf(all.filter(({ plan }) => plan === "same")),
    left: [...left],
    published: namesOf(toPublish),
  };
});
