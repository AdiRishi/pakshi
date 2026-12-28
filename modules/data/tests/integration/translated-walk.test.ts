import type { Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { afterEach, expect, it, vi } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { draftOf } from "../../src/importing/save.ts";
import { copyEntry, deleteEntry, publish, saveDraft, unpublish } from "../../src/index.ts";
import { bringBackEntry } from "../../src/publishing/bring-back.ts";
import { findEntry, storeDrafts } from "../../src/publishing/draft.ts";
import { describeRepeat, repeat } from "../../src/publishing/repeat.ts";
import { listVersions, restoreVersion } from "../../src/publishing/versions.ts";
import { findCollection } from "../../src/schema/collections.ts";
import { openEntry } from "../../src/studio/entries/open.ts";
import { randomFrom } from "../random.ts";
import { collection, openSite, siteOf } from "../site.ts";

/*
 * Staff do whatever they like with a page in three languages. After each step, the draft and the page
 * of every language are compared with a small model of what they should say.
 */

const everyLanguage = ["en", "fr", "de"] as const;
type Language = (typeof everyLanguage)[number];

const needed = { kind: "text", translated: true } as const;
const note = { ...needed, optional: true } as const;
const seats = { kind: "number", optional: true } as const;
const steps: Fields[string] = {
  kind: "list",
  optional: true,
  fields: {
    name: needed,
    note,
    seats,
    parts: { kind: "list", optional: true, fields: { name: needed, seats } },
  },
};
const siteWith = (languages: readonly [string, ...string[]], needsSections: boolean) =>
  siteOf(
    {
      pages: collection("content", {
        day: { kind: "date" },
        sections: {
          kind: "blocks",
          ...(!needsSections && { optional: true }),
          types: { hall: { name: needed, note, seats }, plan: { note, steps }, photo: { seats } },
        },
        about: { kind: "group", optional: true, fields: { note, seats, steps } },
      }),
    },
    { languages },
  );

const readList = Schema.decodeUnknownOption(Schema.Array(Schema.Json));
const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** An item. The group is one too, and it has no words that a page needs. */
interface Item {
  readonly id: string;
  readonly kind: "hall" | "plan" | "photo" | "step" | "part" | "about";
  seats: number | null;
  readonly inside: Item[];
}
interface Words {
  name?: string | null;
  note?: string | null;
}
type WordsOf = Record<string, Words>;
interface Tree {
  readonly sections: Item[];
  readonly about: Item;
}
interface Draft {
  readonly tree: Tree;
  readonly words: Record<Language, WordsOf>;
}
interface Page {
  readonly tree: Tree;
  readonly words: WordsOf;
}

const hasName = ({ kind }: Item) => ["hall", "step", "part"].includes(kind);
const hasNote = ({ kind }: Item) => ["hall", "plan", "step", "about"].includes(kind);
const isHolder = ({ kind }: Item) => ["plan", "about", "step"].includes(kind);
const deep = (items: readonly Item[]): Item[] =>
  items.flatMap((item) => [item, ...deep(item.inside)]);
const itemsIn = ({ sections, about }: Tree) => deep([...sections, about]);

function show(item: Item, words: WordsOf): Row {
  const { name = null, note: said = null } = words[item.id] ?? {};
  const inside = item.inside.map((one) => show(one, words));
  return {
    ...(item.kind !== "about" && { id: item.id }),
    ...(["hall", "plan", "photo"].includes(item.kind) && { type: item.kind }),
    ...(hasName(item) && { name }),
    ...(hasNote(item) && { note: said }),
    ...(item.kind !== "plan" && { seats: item.seats }),
    ...(["plan", "about"].includes(item.kind) && { steps: inside }),
    ...(item.kind === "step" && { parts: inside }),
  };
}
const showPage = ({ tree, words }: Page): Row => ({
  sections: tree.sections.map((item) => show(item, words)),
  about: show(tree.about, words),
});

/** What somebody reads of it: an empty value is as good as none. */
function read(value: Json, withIds = true): Json {
  const items = Option.getOrUndefined(readList(value));
  if (items) return items.map((one) => read(one, withIds));
  const object = Option.getOrUndefined(readObject(value));
  if (!object) return value;
  return Object.fromEntries(
    Object.entries(object)
      .filter(([key, one]) => one !== null && (withIds || key !== "id"))
      .toSorted(([one], [other]) => (one < other ? -1 : 1))
      .map(([key, one]) => [key, read(one, withIds)]),
  );
}
const readPage = (row: Row | null | undefined, withIds = true) =>
  row ? read({ sections: row["sections"] ?? null, about: row["about"] ?? null }, withIds) : null;

/** What a page shows once others publish `next`: its own words, and no item that it has none for. */
function shownElsewhere(next: Tree, { tree, words }: Page) {
  const known = new Set(itemsIn(tree).map(({ id }) => id));
  let isLacking = false;
  const visit = (items: readonly Item[]): Item[] =>
    items.flatMap((item) => {
      if (!known.has(item.id) && hasName(item)) {
        isLacking = true;
        return [];
      }
      return [{ ...item, inside: visit(item.inside) }];
    });
  const about = { ...next.about, inside: visit(next.about.inside) };
  return { page: { tree: { sections: visit(next.sections), about }, words }, isLacking };
}

interface Difference {
  readonly what: string;
  readonly got: Json;
  readonly wanted: Json;
  /** The last steps before it. */
  readonly after: string;
}

/** Takes some steps, and stops at the first one after which something isn't as it should be. */
async function walk(seed: number, length: number): Promise<readonly Difference[]> {
  const { below, pick, chance } = randomFrom(seed);
  const needsSections = seed % 2 === 0;
  let known: Language[] = [...everyLanguage];
  const release = () =>
    siteWith(known.length === 3 ? ["en", "fr", "de"] : ["en", "fr"], needsSections);
  const site = await openSite(release());
  const entry = { collection: "pages", id: "page" };

  let count = 0;
  const next = (what: string) => `${what}${(count += 1)}`;
  let draft: Draft = {
    tree: { sections: [], about: { id: "about", kind: "about", seats: null, inside: [] } },
    words: { en: {}, fr: {}, de: {} },
  };
  let online: Partial<Record<Language, Page>> = {};
  const versions: Draft[] = [];
  const removed: { readonly item: Item; readonly from: string }[] = [];
  const trail: string[] = [];
  const differences: Difference[] = [];
  const compare = (what: string, got: Json, wanted: Json) => {
    if (JSON.stringify(got) !== JSON.stringify(wanted))
      differences.push({ what, got, wanted, after: trail.slice(-12).join(", ") });
  };

  const rowIn = (language: Language, { tree, words }: Draft): Row => ({
    day: "2027-01-04",
    ...showPage({ tree, words: words[language] }),
  });
  const revision = async () => (await site.during(findEntry(entry))).revision;
  const save = async (language: Language, changed: Draft, isNew = false) => {
    const values = rowIn(language, changed);
    const before = isNew ? null : await revision();
    await site.during(saveDraft({ ...entry, language, values, seo: {}, revision: before }));
    draft = changed;
  };
  /** The words of an item that is gone are gone too, once somebody publishes the page without it. */
  const withoutGone = ({ tree, words }: Draft): Draft => {
    const there = new Set(itemsIn(tree).map(({ id }) => id));
    const kept = (all: WordsOf) =>
      Object.fromEntries(Object.entries(all).filter(([id]) => there.has(id)));
    return { tree, words: { en: kept(words.en), fr: kept(words.fr), de: kept(words.de) } };
  };

  const listsIn = ({ tree }: Draft) => [
    { id: "sections", items: tree.sections, takes: ["hall", "plan", "photo"] as const },
    ...itemsIn(tree)
      .filter(isHolder)
      .map(({ id, kind, inside }) => ({
        id,
        items: inside,
        takes: [kind === "step" ? "part" : "step"] as const,
      })),
  ];
  const make = (language: Language, kind: Item["kind"], { words }: Draft): Item => {
    const id = next("item");
    words[language][id] = {
      ...(chance(0.85) && { name: next("name") }),
      ...(chance(0.4) && { note: next("note") }),
    };
    const kindInside = kind === "plan" ? "step" : kind === "step" ? "part" : undefined;
    const many = kindInside ? below(3) : 0;
    const inside = Array.from({ length: many }, () =>
      make(language, kindInside ?? "part", { tree: draft.tree, words }),
    );
    return { id, kind, seats: kind === "plan" ? null : below(9), inside };
  };

  /** What somebody does to a draft in one language. `false` if there is nothing to do it to. */
  const edits = {
    add(language, now) {
      const { items, takes } = pick(listsIn(now));
      items.splice(below(items.length + 1), 0, make(language, pick<Item["kind"]>(takes), now));
    },
    move(_, now) {
      const { items } = pick(listsIn(now));
      const [item] = items.splice(below(items.length), 1);
      if (!item) return false;
      items.splice(below(items.length + 1), 0, item);
    },
    remove(_, now) {
      const { id, items } = pick(listsIn(now));
      const [item] = items.splice(below(items.length), 1);
      if (!item) return false;
      removed.push({ item, from: id });
    },
    bringBack(_, now) {
      const last = removed.pop();
      const list = listsIn(now).find(({ id }) => id === last?.from);
      const there = new Set(itemsIn(now.tree).map(({ id }) => id));
      if (!last || !list || deep([last.item]).some(({ id }) => there.has(id))) return false;
      list.items.push(structuredClone(last.item));
    },
    write(language, now) {
      const item = pick(itemsIn(now.tree));
      const words = (now.words[language][item.id] ??= {});
      if (hasName(item) && chance(0.6)) words.name = chance(0.9) ? next("name") : null;
      else words.note = chance(0.7) ? next("note") : null;
    },
    finish(language, now) {
      for (const { id } of itemsIn(now.tree).filter(hasName))
        (now.words[language][id] ??= {}).name ??= next("name");
    },
    count(_, now) {
      const items = itemsIn(now.tree).filter(({ kind }) => kind !== "plan");
      pick(items).seats = chance(0.8) ? below(99) : null;
    },
  } satisfies Record<string, (language: Language, draft: Draft) => boolean | void>;

  const check = async (what: string) => {
    trail.push(what);
    const opened = await site.during(openEntry(entry));
    for (const language of known) {
      const page = online[language];
      const wanted = page ? read(showPage(page)) : null;
      const shown = readPage(await site.get("pages", "page", { language }));
      compare(`the page in ${language}`, shown, wanted);
      const values = opened.languages.find((one) => one.language === language)?.values;
      const written = read(showPage({ tree: draft.tree, words: draft.words[language] }));
      compare(`the draft in ${language}`, readPage(values), written);
      const { changed = [], lacking = [] } = opened.state ?? {};
      // If others leave something out, it can be marked while its own page stays the same.
      const isSame = page !== undefined && JSON.stringify(written) === JSON.stringify(wanted);
      if (isSame && !lacking.length)
        compare(`${language} is marked as changed`, changed.includes(language), false);
    }
  };

  /** Puts `out` online in some languages, or finds out that it can't be. */
  const goOnline = async (
    out: Draft,
    languages: readonly Language[],
    send: () => Promise<void>,
  ) => {
    const isMissing = languages.some((language) =>
      itemsIn(out.tree).some((item) => hasName(item) && !out.words[language][item.id]?.name),
    );
    const others = known.flatMap((language) => {
      const page = online[language];
      if (!page || languages.includes(language)) return [];
      return [{ language, before: page, ...shownElsewhere(out.tree, page) }];
    });
    const isEmpty =
      needsSections &&
      (!out.tree.sections.length ||
        others.some(
          ({ page, before }) => !page.tree.sections.length && before.tree.sections.length,
        ));
    const isRefused = await send().then(
      () => false,
      () => true,
    );
    compare(`${languages.join()} is refused`, isRefused, isMissing || isEmpty);
    if (isRefused) return false;
    const { tree, words } = structuredClone(withoutGone(out));
    for (const language of languages) online[language] = { tree, words: words[language] };
    for (const { language, page } of others) online[language] = page;
    versions.push({ tree, words });
    const { state } = await site.during(openEntry(entry));
    const lacking = others.filter(({ isLacking }) => isLacking).map(({ language }) => language);
    compare("what lacks something", state?.lacking ?? [], lacking);
    return true;
  };

  const looksLikeDraft = async (id: string, how: string) => {
    const { languages } = await site.during(openEntry({ ...entry, id }));
    for (const language of known) {
      const values = languages.find((one) => one.language === language)?.values;
      const wanted = readPage(rowIn(language, draft), false);
      compare(`${how}, in ${language}`, readPage(values, false), wanted);
    }
  };

  /** What staff and an import do to the whole page. */
  const steps = {
    async publish(language) {
      const languages = known.filter((one) => one === language || chance(0.3));
      const input = { ...entry, languages, revision: await revision() };
      if (await goOnline(draft, languages, () => site.during(publish(input))))
        draft = withoutGone(draft);
    },
    async plan(language) {
      const planned = structuredClone(draft);
      const at = Date.now() + 60_000;
      const input = { ...entry, languages: [language], revision: await revision(), at };
      const isPlanned = await site.staff("content.schedule", input).then(
        () => true,
        () => false,
      );
      if (!isPlanned) return false;
      // Somebody goes on writing, and that stays a draft.
      const later = structuredClone(draft);
      if (edits.remove(language, later) !== false) await save(language, later);
      vi.setSystemTime(at);
      await goOnline(planned, [language], site.settle);
    },
    async takeOffline(language) {
      if (!online[language]) return false;
      await site.during(unpublish({ ...entry, languages: [language], revision: await revision() }));
      delete online[language];
    },
    async putBack() {
      const list = await site.during(listVersions(entry));
      const version = versions[(list.length ? pick(list).number : 0) - 1];
      if (!version) return false;
      const number = versions.indexOf(version) + 1;
      const before = draft;
      await site.during(restoreVersion({ ...entry, number, revision: await revision() }));
      // What nobody had published is a version now, so that it isn't lost.
      const [newest] = await site.during(listVersions(entry));
      if (newest && newest.number > versions.length) versions.push(structuredClone(before));
      draft = structuredClone(version);
    },
    async deleteAndUndo() {
      await site.during(deleteEntry({ ...entry, revision: await revision() }));
      await site.during(bringBackEntry(entry));
      online = {};
    },
    async importAgain() {
      const file = known.map((language) => ({
        language,
        values: rowIn(language, draft),
        seo: { title: null, description: null },
        oldPaths: [],
      }));
      // Most files have no IDs in them.
      const nameless = file.map((each) => ({ ...each, values: withoutIds(each.values) }));
      const id = next("copy");
      const before = await site.during(findEntry(entry));
      await site.during(
        Effect.gen(function* () {
          const pages = yield* findCollection("pages");
          const again = yield* draftOf(pages, { id: "page", languages: file });
          yield* storeDrafts(pages, [{ id: "page", draft: again, before }]);
          const fresh = yield* draftOf(pages, { id, languages: nameless });
          yield* storeDrafts(pages, [{ id, draft: fresh }]);
        }),
      );
      await looksLikeDraft(id, "imported without IDs");
      const words = { ...draft.words };
      for (const language of everyLanguage) if (!known.includes(language)) words[language] = {};
      draft = withoutGone({ tree: draft.tree, words });
    },
    async copy() {
      const id = next("copy");
      await site.during(copyEntry(entry, { id }));
      await looksLikeDraft(id, "copied");
    },
    async repeat() {
      const there = known.filter((language) => online[language]);
      if (!there.length) return false;
      const id = next("copy");
      await site.during(
        Effect.gen(function* () {
          const { revision: now } = yield* describeRepeat(entry);
          const copies = [{ id, day: "2027-01-11" }];
          yield* repeat({ ...entry, start: "day", moving: ["day"], copies, revision: now });
        }),
      );
      for (const language of there) {
        const [copy, original] = await Promise.all(
          [id, "page"].map((one) => site.get("pages", one, { language })),
        );
        compare(`repeated, in ${language}`, readPage(copy, false), readPage(original, false));
      }
    },
    async release() {
      known = known.length === 3 ? ["en", "fr"] : [...everyLanguage];
      await site.release(release());
    },
  } satisfies Record<string, (language: Language) => Promise<boolean | void>>;

  await save("en", draft, true);
  const often = ["add", "write", "finish", "finish", "bringBack", "publish", "publish"] as const;
  const all = [...namesOf(edits), ...namesOf(steps), ...often];
  for (let step = 0; step < length && !differences.length; step += 1) {
    const language = pick(known);
    const what = pick(all);
    if (isIn(edits, what)) {
      const changed = structuredClone(draft);
      if (edits[what](language, changed) === false) continue;
      await save(language, changed);
    } else if ((await steps[what](language)) === false) continue;
    await check(`${what} ${language}`);
  }
  return differences;
}

const isIn = <All extends object>(all: All, name: PropertyKey): name is keyof All =>
  Object.hasOwn(all, name);
const namesOf = <All extends object>(all: All) =>
  // SAFETY: These objects have no other keys than the ones in their types.
  Object.keys(all) as (keyof All)[];

const withoutIds = (values: Row): Row =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, unnamed(value)]));
function unnamed(value: Json): Json {
  const items = Option.getOrUndefined(readList(value));
  if (items) return items.map(unnamed);
  const object = Option.getOrUndefined(readObject(value));
  if (!object) return value;
  return withoutIds(Object.fromEntries(Object.entries(object).filter(([key]) => key !== "id")));
}

afterEach(() => vi.useRealTimers());

it.each(Array.from({ length: 24 }, (_, index) => index + 1))(
  "keeps every word in the page of walk %i",
  { timeout: 30_000 },
  async (seed) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    expect(await walk(seed, 45)).toEqual([]);
  },
);
