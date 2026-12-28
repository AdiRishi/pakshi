import {
  divideWords,
  type FieldDefinition,
  type Fields,
  valueIn,
  wordsKeyOf,
} from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";
import { expect, it } from "vitest";

import { Draft, type Opened, readIn } from "../../src/content/draft.ts";
import { type Item, readItems } from "../../src/fields/values.ts";

/*
 * Two people write in the same page, each in both languages. After every save, a list of cells says
 * what each of them changed, and the page has to have exactly that: a word, a number, an item that
 * came or went, an order. What contradicts itself has to be a question.
 */

const sections: FieldDefinition = {
  kind: "list",
  fields: {
    name: { kind: "text", translated: true },
    seats: { kind: "number" },
    questions: {
      kind: "list",
      fields: { name: { kind: "text", translated: true }, seats: { kind: "number" } },
    },
  },
};
const fields: Fields = { sections };
const byName = (name: string) => name;
const languages = ["en", "fr"] as const;
type Language = (typeof languages)[number];
const seo = { title: null, description: null, image: null };

const inside = (item: Item) => readItems(item["questions"]);
const allIn = (items: readonly Item[]) => items.flatMap((item) => [item, ...inside(item)]);

/** Keeps a page as the Runtime does, with the words of each language apart. */
function openPage(start: readonly Item[]) {
  let shared: Json = divideWords(sections, start, byName).shared;
  const own: Record<Language, Json> = { en: divideWords(sections, start, byName).own, fr: [] };
  let number = 1;
  const read = (language: Language): readonly Item[] => {
    const kept = {
      shared: { sections: shared },
      own: { [wordsKeyOf("sections")]: own[language] },
    };
    const complete = ({ id, ...item }: Item): Item => ({
      name: null,
      ...item,
      id,
      ...("questions" in item && {
        questions: readItems(item["questions"]).map((one) => ({ name: null, ...one })),
      }),
    });
    return readItems(valueIn(sections, "sections", kept, byName)).map(complete);
  };
  const state = () => ({
    revision: String(number),
    draftRevision: String(number),
    published: [],
    changed: [],
    rewritten: [],
    lacking: [],
    scheduled: null,
    offline: null,
    publishedAt: null,
    review: null,
    problem: null,
    lastStep: null,
    updatedAt: number,
    updatedBy: "Olga",
  });
  const open = (): Opened => ({
    state: state(),
    languages: languages.map((language) => ({
      language,
      values: { sections: read(language) },
      seo,
      seoFromEntry: seo,
    })),
    addresses: [],
    tree: null,
    actions: [],
    described: {},
    titles: [],
  });
  const answers = {
    "content.open": open,
    "content.save_draft": (input: {
      readonly language: Language;
      readonly values: { readonly sections: Json };
      readonly revision: string;
    }) => {
      if (input.revision !== String(number))
        throw new StaffRefusal({ _tag: "Refusal", code: "condition", message: "It has changed." });
      number += 1;
      const parts = divideWords(sections, input.values.sections, byName, own[input.language]);
      shared = parts.shared;
      own[input.language] = parts.own;
      return state();
    },
  };
  /** `isCut` says whether a call loses its answer, or doesn't even arrive. */
  const visit = (isCut: () => "before" | "after" | false) =>
    new Draft(
      {
        // SAFETY: A draft only makes these two calls.
        client: {
          call: async (name: keyof typeof answers, input: never) => {
            const cut = isCut();
            if (cut === "before") throw new Error("Nothing arrived.");
            const answer = answers[name](input);
            if (cut === "after") throw new Error("The answer got lost.");
            return answer;
          },
        } as never,
        collection: "pages",
        id: "one",
        fields,
        start: {},
        firstLanguage: "en",
        onSaved: () => {},
      },
      open(),
    );
  return { read, open, visit };
}
type Page = ReturnType<typeof openPage>;

/** What a page says, one line for each thing that somebody can change by itself. */
function cellsOf(read: Page["read"]) {
  const cells = new Map<string, Json>();
  const items = read("en");
  for (const item of allIn(items)) {
    cells.set(`there/${item.id}`, true);
    cells.set(`seats/${item.id}`, item["seats"] ?? null);
  }
  for (const language of languages)
    for (const item of allIn(read(language)))
      cells.set(`${language}/${item.id}`, item["name"] ?? null);
  cells.set(
    "order/page",
    items.map(({ id }) => id),
  );
  for (const item of items)
    cells.set(
      `order/${item.id}`,
      inside(item).map(({ id }) => id),
    );
  return cells;
}

/** Random choices that are the same in every run. */
function randomFrom(seed: number) {
  let state = seed;
  const below = (limit: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0;
    return ((state ^ (state >>> 12)) >>> 0) % limit;
  };
  return {
    below,
    pick: <One>(all: readonly One[]): One => {
      const one = all[below(all.length)];
      if (one === undefined) throw new Error("There is nothing to pick from.");
      return one;
    },
  };
}

interface Difference {
  readonly cell: string;
  readonly got: Json;
  readonly wanted: Json;
  readonly after: string;
}

async function walk(seed: number, length: number): Promise<readonly Difference[]> {
  const { below, pick } = randomFrom(seed);
  let count = 0;
  const next = (what: string) => `${what}${(count += 1)}`;
  const make = (questions?: readonly Item[]): Item => ({
    id: next("i"),
    name: next("w"),
    seats: below(9),
    ...(questions && { questions }),
  });
  const page = openPage([make([make(), make()]), make([]), make([make()])]);
  let isOnline = true;
  const isCut = () => !isOnline && pick(["before", "after", false] as const);
  const people = ["Olga", "Ravi"].map((name) => ({
    name,
    draft: page.visit(isCut),
    wrote: new Map<string, Json>(),
    /** Written, and then taken out with its item. It is there again if the item stays after all. */
    withdrawn: new Map<string, Json>(),
    /** Words that went back to what they were before. */
    undone: new Map<string, Json>(),
    /** Sent without an answer, so the Runtime can have it. */
    sent: new Map<string, readonly Json[]>(),
    /** The page when this person last read it. */
    seen: cellsOf(page.read),
  }));
  type Person = (typeof people)[number];
  const trail: string[] = [];
  const differences: Difference[] = [];
  const compare = (cell: string, got: Json = null, wanted: Json = null) => {
    if (!isSameJson(got, wanted))
      differences.push({ cell, got, wanted, after: trail.slice(-12).join(", ") });
  };

  const edit = ({ draft, wrote, withdrawn, undone, seen }: Person, language: Language) => {
    const { saved, edits } = draft.read();
    const items = readItems(readIn(fields, { ...saved, ...edits }, "sections", language));
    const { id: place, list } = pick([
      { id: "page", list: [...items] },
      ...items.map((item) => ({ id: item.id, list: [...inside(item)] })),
    ]);
    const item = list.length ? pick(list) : undefined;
    const at = item ? list.indexOf(item) : 0;
    const kinds = [
      "word",
      "word",
      "word",
      "undo",
      "undo",
      "seats",
      "add",
      "remove",
      "move",
    ] as const;
    const what = pick(kinds);
    if (what !== "add" && !item) return undefined;
    if (what === "add") {
      const added = make(place === "page" ? [make()] : undefined);
      list.splice(at, 0, added);
      for (const one of allIn([added])) {
        wrote.set(`there/${one.id}`, true);
        wrote.set(`seats/${one.id}`, one["seats"] ?? null);
        wrote.set(`${language}/${one.id}`, one["name"] ?? null);
      }
    } else if (item && what === "word") {
      const name = next("w");
      list[at] = { ...item, name };
      wrote.set(`${language}/${item.id}`, name);
      undone.delete(`${language}/${item.id}`);
    } else if (item && what === "undo") {
      const cell = `${language}/${item.id}`;
      const name = seen.get(cell);
      if (!wrote.delete(cell) || name === undefined) return undefined;
      list[at] = { ...item, name };
      undone.set(cell, name);
    } else if (item && what === "seats") {
      const number = 100 + (count += 1);
      list[at] = { ...item, seats: number };
      wrote.set(`seats/${item.id}`, number);
    } else if (item) {
      list.splice(at, 1);
      if (what === "move") {
        list.push(item);
        wrote.set(
          `order/${place}`,
          list.map(({ id }) => id),
        );
      } else
        for (const { id } of allIn([item])) {
          for (const kind of ["seats", "order", ...languages]) {
            const cell = `${kind}/${id}`;
            if (wrote.has(cell)) withdrawn.set(cell, wrote.get(cell) ?? null);
            wrote.delete(cell);
            undone.delete(cell);
          }
          wrote.set(`there/${id}`, null);
        }
    }
    const changed =
      place === "page"
        ? list
        : items.map((one) => (one.id === place ? { ...one, questions: list } : one));
    draft.write("sections", language, changed);
    draft.stop();
    return `${what} ${item?.id ?? place} in ${language}`;
  };

  const save = async (person: Person) => {
    const { draft, wrote, withdrawn, undone, sent, seen } = person;
    const before = cellsOf(page.read);
    const mine = new Set<string>();
    let isAsked = false;
    isOnline = below(5) > 0;
    if (!isOnline && !draft.read().clash) {
      for (const [cell, value] of [...wrote, ...undone])
        sent.set(cell, [...(sent.get(cell) ?? []), value]);
      const isSaved = await draft.save();
      draft.stop();
      isOnline = true;
      if (!isSaved) {
        trail.push("(cut off)");
        return;
      }
    }
    isOnline = true;
    for (let tries = 0; tries < 9; tries += 1) {
      for (const key of draft.read().clash?.keys ?? []) {
        isAsked = true;
        const whose = pick(["mine", "theirs"] as const);
        if (whose === "mine") mine.add(key.slice(0, key.indexOf("/")));
        draft.choose(key, whose);
      }
      if (await draft.save()) break;
    }
    draft.stop();
    trail.push(isAsked ? `(asked, kept ${[...mine].join(" and ") || "nothing"})` : "(not asked)");
    const after = cellsOf(page.read);
    const isThere = (id: string) => after.get(`there/${id}`) === true;
    if (!isAsked) {
      for (const [cell, value] of wrote) {
        if (cell.startsWith("order/")) continue;
        // If it had arrived before, a colleague may have seen and changed it since.
        const isSeen = sent.get(cell)?.some((one) => isSameJson(one, value));
        if (!isSeen || !isSameJson(after.get(cell), before.get(cell)))
          compare(cell, after.get(cell), value);
      }
      // Nobody may lose the words that a colleague has written in something that they took out.
      for (const [cell, value] of wrote)
        if (cell.startsWith("there/") && value === null)
          for (const language of languages) {
            const word = `${language}/${cell.slice(cell.indexOf("/") + 1)}`;
            if (before.has(word) && seen.has(word) && !sent.size)
              compare(`${word}, taken out`, before.get(word), seen.get(word));
          }
    }
    for (const [cell, value] of before) {
      const [kind = "", id = ""] = cell.split("/");
      const isLanguage = kind === "en" || kind === "fr";
      if (withdrawn.has(cell) && isSameJson(after.get(cell), withdrawn.get(cell))) continue;
      if (wrote.has(cell) || (isAsked && mine.has(isLanguage ? kind : "shared"))) continue;
      if (kind === "order") {
        if (id !== "page" && !isThere(id)) continue;
        const both = new Set(
          readIds(after.get(cell)).filter((one) => readIds(value).includes(one)),
        );
        compare(
          cell,
          readIds(after.get(cell)).filter((one) => both.has(one)),
          readIds(value).filter((one) => both.has(one)),
        );
      } else if (kind === "there") {
        if (!isAsked) compare(cell, after.get(cell), value);
      } else if (isThere(id)) {
        // Somebody takes back what the Runtime already has of them, and not what a colleague wrote.
        const isBack = undone.has(cell) && sent.get(cell)?.some((one) => isSameJson(one, value));
        compare(cell, after.get(cell), isBack ? undone.get(cell) : value);
      }
    }
    wrote.clear();
    withdrawn.clear();
    undone.clear();
    sent.clear();
    read(person);
  };
  const read = (person: Person) => {
    person.draft.receive(page.open());
    person.seen = cellsOf(page.read);
  };

  for (let step = 0; step < length && !differences.length; step += 1) {
    const person = pick(people);
    const what = pick(["edit", "edit", "edit", "save"] as const);
    if (what === "save") {
      trail.push(`${person.name} saves`);
      await save(person);
    } else {
      const done = edit(person, pick(languages));
      if (done) trail.push(`${person.name}: ${done}`);
    }
  }
  return differences;
}

const isSameJson = (one: Json = null, other: Json = null) =>
  JSON.stringify(one) === JSON.stringify(other);
const readIds = (value: Json | undefined): readonly string[] =>
  Array.isArray(value) ? value.map(String) : [];

it.each(Array.from({ length: 60 }, (_, index) => index + 1))(
  "keeps what each of two people changed, or asks, in walk %i",
  async (seed) => {
    expect(await walk(seed, 40)).toEqual([]);
  },
);
