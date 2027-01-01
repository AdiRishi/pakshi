import { createHmac, randomUUID } from "node:crypto";

import type { Outcomes } from "@repo/data/contract/importing";
import { priceFields, productsCollection } from "@repo/definition";
import { createStaffClient, type StaffClient } from "@repo/staff-client";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Semaphore from "effect/Semaphore";

import { ask, type ImportRefused, ImportStopped } from "./ask.ts";
import { checkAll, refuseMistakes, slugsOf } from "./check.ts";
import { convertEntry, type Converted, type Target } from "./convert.ts";
import { type ImportFile, lookAtFile, openFile } from "./files.ts";
import { inGroups } from "./groups.ts";
import { importProducts, readProducts } from "./import-products.ts";
import { withoutTwins } from "./old-addresses.ts";
import { type NamedEntry, readFolder } from "./read-folder.ts";
import { readTable } from "./read-table.ts";
import type { FileField } from "./values.ts";

export interface ImportOptions {
  readonly collection: string;
  readonly folder: string;
  readonly publish: boolean;
  readonly dryRun: boolean;
  /** Whose format the numbers of a spreadsheet have. */
  readonly numberLocale?: string | undefined;
}

/** `left` is what staff have changed, planned, published, withdrawn or deleted since the last import. */
type Plan = "new" | "changed" | "same" | "left";

interface ToImport {
  readonly named: NamedEntry;
  readonly converted: Converted;
  /** Another one whenever the entry or one of its files is different. */
  readonly source: string;
  readonly plan: Plan;
  readonly isPublished: boolean;
}

const sourceOf = (
  { key }: Target,
  { entry, account }: NamedEntry,
  { files }: Converted,
  found: Found,
) =>
  createHmac("sha256", key)
    .update(
      JSON.stringify([
        entry,
        files.map(({ file }) => found.get(file)?.hash ?? null),
        // An empty cell says something else than no column.
        ...(account === undefined ? [] : [account]),
      ]),
    )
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
    const source = sourceOf(target, named, converted, files);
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
const uploader = (staff: StaffClient, target: Target, files: Found) => {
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
  const once = Effect.fnUntraced(function* ({ file: name, field }: Converted["files"][number]) {
    const key = `${field.kind} ${name}`;
    const work = started.get(key) ?? (yield* Effect.cached(upload(name, field)));
    started.set(key, work);
    return [key, yield* work] as const;
  });
  return Effect.fnUntraced(function* (group: readonly ToImport[]) {
    const needed = group.flatMap(({ converted }) => converted.files);
    const uploaded = new Map(yield* Effect.forEach(needed, once, { concurrency: 6 }));
    const idOf = (file: string, { kind }: FileField) => uploaded.get(`${kind} ${file}`) ?? null;
    return group.map(({ named, source }) => ({
      entry: convertEntry(target, named, idOf).entry,
      source,
    }));
  });
};

const count = (entries: number) => (entries === 1 ? "1 entry" : `${entries} entries`);

/** What the folder has for this collection: one file for each entry, or a spreadsheet of records. */
const readEntries = Effect.fnUntraced(function* (
  folder: string,
  target: Target,
  numberLocale?: string,
) {
  if (target.made === "records" || target.made === "people")
    return yield* readTable(folder, target, numberLocale);
  const { entries, mistakes } = yield* readFolder(folder);
  const [, second] = entries;
  if (target.made !== "single" || !second) return { entries, mistakes };
  const text = `${target.collection} is a single, which has only one entry. Leave one file in the folder.`;
  return { entries, mistakes: [...mistakes, { file: second.file, text }] };
});

/** Each page follows its parent. Named addresses go first, before Pakshi can make the same ones. */
function inPublicationOrder(target: Target, all: readonly ToImport[], left: ReadonlySet<string>) {
  const slugs = slugsOf(target);
  const unders = Object.values(target.fields).flatMap((field) =>
    field.kind === "slug" && field.under !== undefined ? [field.under] : [],
  );
  const aboveOf = new Map(
    all.map(({ converted: { entry } }) => [
      entry.id,
      entry.languages.flatMap(({ values }) => unders.map((under) => values[under])),
    ]),
  );
  const depthOf = (id: string, passed: readonly string[]): number => {
    const above = (aboveOf.get(id) ?? [])
      .filter(Predicate.isString)
      .filter((one) => aboveOf.has(one) && !passed.includes(one));
    return Math.max(0, ...above.map((one) => depthOf(one, [...passed, one]) + 1));
  };
  const depth = ({ converted: { entry } }: ToImport) => depthOf(entry.id, [entry.id]);
  const namesAddress = ({ converted }: ToImport) =>
    converted.entry.languages.every(({ values }) => slugs.every((slug) => values[slug]));
  return all
    .filter(({ converted }) => !left.has(converted.name))
    .toSorted((a, b) => depth(a) - depth(b) || Number(namesAddress(b)) - Number(namesAddress(a)));
}

const openTarget = Effect.fnUntraced(function* (staff: StaffClient, collection: string) {
  const opened = yield* ask(() => staff.call("import.open", { collection }));
  const { currency, fields } = opened;
  const { variants } = fields;
  return {
    ...opened,
    collection,
    now: yield* Clock.currentTimeMillis,
    fields:
      currency && variants?.kind === "list"
        ? {
            ...fields,
            variants: { ...variants, fields: { ...variants.fields, ...priceFields(currency) } },
          }
        : fields,
  } satisfies Target;
});

/** Does it for all of them, a group at a time. Any group can be done again. */
const inGroupsOfEntries = (left: Set<string>, report: (step: string) => Effect.Effect<void>) =>
  Effect.fnUntraced(function* <R>(
    doing: string,
    some: readonly ToImport[],
    work: (group: readonly ToImport[]) => Effect.Effect<Outcomes, ImportStopped | ImportRefused, R>,
  ) {
    const groups = inGroups(some, ({ converted }) => converted.entry);
    let done = 0;
    let reported = 0;
    yield* Effect.forEach(
      groups,
      Effect.fnUntraced(function* (group) {
        const outcomes = yield* work(group);
        for (const [index, { converted }] of group.entries()) {
          const { message, isStaffs = false } = outcomes[index] ?? {};
          // Somebody can open Studio while this runs, and what they save there stays.
          if (isStaffs) left.add(converted.name);
          else if (message !== undefined)
            return yield* new ImportStopped({
              reason: `${converted.file} can't be imported. ${message}`,
            });
        }
        done += group.length;
        if (done < some.length && done < reported + 500) return;
        reported = done;
        yield* report(`${doing} ${done} of ${some.length}`);
      }),
      { concurrency: 4 },
    );
  });

/** Imports a folder into a collection. Nothing changes before all of it is right. */
export const importFolder = Effect.fn("importFolder")(function* (
  options: ImportOptions,
  send: (path: string, init: RequestInit) => Promise<Response>,
  report: (step: string) => Effect.Effect<void>,
) {
  const { collection, folder, publish, dryRun } = options;
  const staff = createStaffClient({ send });
  const target = yield* openTarget(staff, collection);
  const { currency } = target;
  const spreadsheet = collection === productsCollection && (yield* readProducts(folder));
  if (spreadsheet && currency)
    return yield* importProducts(spreadsheet, { ...options, staff, target, currency, report });
  const read = yield* readEntries(folder, target, options.numberLocale);
  const { entries: written, mistakes } = read;
  const { entries, leftOut } = withoutTwins(written);
  yield* report(`Checking ${count(entries.length)}`);
  const files = yield* lookAtFiles(folder, target, entries);
  const all = findOut(target, entries, files);
  const toSave = all.filter(({ plan }) => plan === "new" || plan === "changed");
  const toPublish = all.filter(
    ({ plan, isPublished }) =>
      publish &&
      target.made !== "people" &&
      (target.made !== "records" || target.moderated) &&
      plan !== "left" &&
      !(plan === "same" && isPublished),
  );
  const checked = yield* checkAll(
    staff,
    target,
    all.map(({ converted }) => converted),
    new Set([...toSave, ...toPublish].map(({ converted }) => converted)),
    files,
    publish,
  );
  yield* refuseMistakes([...mistakes, ...checked.mistakes]);
  const left = new Set(all.flatMap((one) => (one.plan === "left" ? [one.converted.name] : [])));

  if (!dryRun) {
    const upload = uploader(staff, target, files);
    const run = randomUUID();
    // The site's database does one thing at a time, and visitors wait for it as well. So it gets
    // one group after the other, while the files of the next ones are on their way.
    const oneAtATime = yield* Semaphore.make(1);
    const write = (call: () => Promise<Outcomes>) => oneAtATime.withPermit(ask(call));

    const inTurn = inGroupsOfEntries(left, report);
    yield* inTurn(
      "Imported",
      toSave,
      Effect.fnUntraced(function* (group) {
        const entries = yield* upload(group);
        return yield* write(() => staff.call("import.save", { run, collection, entries }));
      }),
    );
    // Once all are there, because one entry can point at another.
    yield* inTurn("Published", inPublicationOrder(target, toPublish, left), (group) => {
      const entries = group.map(({ converted: { entry, publishedAt } }) => ({
        id: entry.id,
        languages: entry.languages.map(({ language }) => language),
        publishedAt,
      }));
      return write(() => staff.call("import.publish", { run, collection, entries }));
    });
  }

  const namesOf = (some: readonly ToImport[]) =>
    some.map(({ converted }) => converted.name).filter((name) => !left.has(name));
  /** The file says something else, and what is there stays. */
  const isSame = ({ converted, plan }: ToImport) =>
    plan === "changed" && checked.same.has(converted);
  const bringsPeople =
    target.made === "people" ||
    all.some(({ converted: { entry } }) => entry.account) ||
    Object.values(target.fields).some(({ kind }) => kind === "account");
  const uninvited =
    bringsPeople && !dryRun ? yield* ask(() => staff.call("import.uninvited", {})) : 0;
  return {
    made: target.made,
    uninvited,
    moderated: target.moderated,
    new: namesOf(all.filter(({ plan }) => plan === "new")),
    changed: namesOf(all.filter((one) => one.plan === "changed" && !isSame(one))),
    same: namesOf(all.filter((one) => one.plan === "same" || isSame(one))),
    left: [...left],
    published: namesOf(toPublish),
    remarks: [...leftOut, ...checked.remarks],
    numbers: "numbers" in read ? read.numbers : [],
  };
});
