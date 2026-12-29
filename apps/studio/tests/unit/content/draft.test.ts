import type { Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { StaffCallFailed, StaffRefusal } from "@repo/staff-client";
import { expect, it } from "vitest";

import { Draft, type EntryState, type Opened } from "../../../src/content/draft.ts";

const fields: Fields = {
  title: { kind: "text", translated: true },
  photo: { kind: "image" },
  price: { kind: "number" },
};
const picture = (id: string, url: string): Json => ({
  $image: { id, url, alt: "Bean plants", width: 800, height: 600 },
});

type Entry = { [name: string]: Json };

/** An entry in the Runtime, which a colleague can change as well. A new one isn't there yet. */
function openEntry(first: { shared: Entry; en: Entry; fr: Entry }, { isNew = false } = {}) {
  let number = isNew ? 0 : 1;
  let savedBy = "Olga";
  let loses = false;
  let lastStep: EntryState["lastStep"] = null;
  let { shared, en, fr } = first;
  let disconnected = false;
  const state = (): EntryState => ({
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
    lastStep,
    updatedAt: number,
    updatedBy: savedBy,
  });
  const seo = { title: null, description: null, image: null };
  const read = (): Opened => ({
    state: number > 0 ? state() : null,
    languages: [
      { language: "en", values: { ...shared, ...en }, seo, seoFromEntry: seo },
      { language: "fr", values: { ...shared, ...fr }, seo, seoFromEntry: seo },
    ],
    addresses: [],
    tree: null,
    actions: [],
    described: {},
    titles: [],
  });
  const save = (language: string, values: Entry, by = "Olga") => {
    savedBy = by;
    const { title, ...rest } = values;
    number += 1;
    shared = { ...shared, ...rest };
    if (title !== undefined) {
      if (language === "en") en = { title };
      else fr = { title };
    }
  };
  const submit = (input: { language: string; values: Entry; revision: string | null }) => {
    const refuse = (code: "condition" | "duplicate") =>
      new StaffRefusal({ _tag: "Refusal", code, message: "It is there already." });
    if (input.revision === null && number > 0) throw refuse("duplicate");
    if (input.revision !== null && input.revision !== String(number)) throw refuse("condition");
    if (disconnected) {
      disconnected = false;
      throw new StaffCallFailed("Offline.");
    }
    save(input.language, input.values, "Mira");
    const isLost = loses;
    loses = false;
    if (isLost) throw new StaffCallFailed("Pakshi didn't answer.");
    return state();
  };
  const draft = new Draft(
    {
      open: async () => {
        if (!number)
          throw new StaffRefusal({ _tag: "Refusal", code: "not_found", message: "Not saved." });
        return read();
      },
      save: async (input) => submit(input),
      fields,
      start: {},
      firstLanguage: "en",
      onSaved: () => {},
    },
    isNew ? null : read(),
  );
  return {
    draft,
    disconnect: () => {
      disconnected = true;
    },
    read,
    colleagueSaves: (language: string, values: Entry) => save(language, values),
    colleagueTakesOffline: () => {
      number += 1;
      lastStep = { did: "unpublish", by: "Wren", isYours: false, at: number };
    },
    /** The Runtime saves the next one, and the connection drops before it says so. */
    loseNextAnswer: () => {
      loses = true;
    },
    now: () => ({ shared, en, fr }),
  };
}

const start = {
  shared: { photo: picture("beans", "/files/beans?signed=1"), price: 20 },
  en: { title: "Gardening" },
  fr: { title: "Jardinage" },
};

it("keeps what a colleague changed elsewhere in the entry", async () => {
  const { draft, colleagueSaves, now } = openEntry(start);
  colleagueSaves("fr", { title: "Le jardin", price: 25 });
  draft.change("en/title", "Gardening for all");

  expect(await draft.save()).toBe(true);
  expect(now()).toMatchObject({
    shared: { price: 25 },
    en: { title: "Gardening for all" },
    fr: { title: "Le jardin" },
  });
  expect(draft.read()).toMatchObject({ clash: null, edits: {} });
});

it("asks when both changed the same text, and saves nothing before the answer", async () => {
  const { draft, colleagueSaves, now } = openEntry(start);
  colleagueSaves("en", { title: "Our garden" });
  draft.change("en/title", "Gardening for all");
  draft.change("shared/price", 30);

  expect(await draft.save()).toBe(false);
  expect(draft.read().clash).toEqual({ by: "Olga", keys: ["en/title"] });
  expect(now()).toMatchObject({ shared: { price: 20 }, en: { title: "Our garden" } });

  draft.choose("en/title", "theirs");
  expect(await draft.save()).toBe(true);
  expect(now()).toMatchObject({ shared: { price: 30 }, en: { title: "Our garden" } });
});

it("doesn't take a new address of the same picture for a change", async () => {
  const { draft, colleagueSaves, now } = openEntry(start);
  colleagueSaves("en", { photo: picture("beans", "/files/beans?signed=2"), price: 25 });
  draft.change("shared/photo", picture("peas", "/files/peas?signed=1"));
  expect(await draft.save()).toBe(true);
  expect(now().shared).toMatchObject({ photo: { $image: { id: "peas" } }, price: 25 });
});

it("keeps both translations and their shared price after a save", async () => {
  const { draft, now } = openEntry(start);
  draft.change("en/title", "Garden club");
  draft.change("fr/title", "Club de jardinage");
  draft.change("shared/price", 30);
  await draft.save();
  expect(now()).toMatchObject({
    en: { title: "Garden club" },
    fr: { title: "Club de jardinage" },
    shared: { price: 30 },
  });
});

it("says nothing when a colleague only plans the entry or sends it back", async () => {
  const { draft, colleagueSaves, read, now } = openEntry(start);
  draft.change("en/title", "Gardening for all");
  // The Runtime names another revision, and the text is the same.
  colleagueSaves("en", {});
  draft.receive(read());
  expect(draft.read()).toMatchObject({ news: null, clash: null, state: { revision: "2" } });
  expect(await draft.save()).toBe(true);
  expect(now().en).toEqual({ title: "Gardening for all" });
});

it("ignores an answer from before the last save that arrives after it", async () => {
  const { draft, read } = openEntry(start);
  const early = read();
  draft.change("en/title", "Gardening for all");
  await draft.save();
  draft.receive(early);
  expect(draft.read()).toMatchObject({ saved: { "en/title": "Gardening for all" }, clash: null });
});

it("ignores that nobody has saved a page yet, once somebody has", async () => {
  const { draft, read } = openEntry({ shared: {}, en: {}, fr: {} }, { isNew: true });
  const early = read();
  draft.change("en/title", "About us");
  await draft.save();
  draft.receive(early);
  expect(draft.read()).toMatchObject({
    saved: { "en/title": "About us" },
    state: { revision: "1" },
  });
});

it("goes on with a new entry when the answer to its first save got lost", async () => {
  const { draft, loseNextAnswer, now } = openEntry({ shared: {}, en: {}, fr: {} }, { isNew: true });
  loseNextAnswer();
  draft.change("en/title", "My long");
  expect(await draft.save()).toBe(false);
  draft.change("en/title", "My long article");
  expect(await draft.save()).toBe(true);
  expect(now().en).toEqual({ title: "My long article" });
});

it("never asks somebody about their own text", async () => {
  const { draft, loseNextAnswer, now } = openEntry(start);
  loseNextAnswer();
  draft.change("en/title", "Gardening f");
  await draft.save();
  draft.change("en/title", "Gardening for all");
  expect(await draft.save()).toBe(true);
  expect(now().en).toEqual({ title: "Gardening for all" });
});

it("keeps asking until somebody has chosen, whatever the colleague does next", async () => {
  const { draft, colleagueSaves, read, now } = openEntry(start);
  colleagueSaves("en", { title: "Our garden" });
  draft.change("en/title", "Gardening for all");
  await draft.save();
  colleagueSaves("en", { price: 40 });
  draft.receive(read());
  expect(draft.read().clash?.keys).toEqual(["en/title"]);
  expect(await draft.save()).toBe(false);
  expect(now().en).toEqual({ title: "Our garden" });
});

it("only says that everything is saved when it is", async () => {
  const { draft, now } = openEntry(start);
  draft.change("en/title", "Gardening f");
  const first = draft.save();
  draft.change("en/title", "Gardening for all");
  expect(await first).toBe(true);
  expect(draft.isUnsaved).toBe(false);
  expect(now().en).toEqual({ title: "Gardening for all" });
});

it("remembers what a colleague changed until this person has looked at it", async () => {
  const { draft, colleagueSaves, read } = openEntry(start);
  colleagueSaves("fr", { title: "Le jardin", price: 25 });
  draft.change("en/title", "Gardening for all");
  await draft.save();
  const { news } = draft.read();
  expect(news?.before).toEqual({ "fr/title": "Jardinage", "shared/price": 20 });

  colleagueSaves("fr", { title: "Notre jardin", price: 20 });
  draft.receive(read());
  expect(draft.read().news).toEqual({ by: "Olga", before: { "fr/title": "Jardinage" } });
  draft.look();
  expect(draft.read().news).toBeNull();
});

it("says that a colleague took it offline, and not that they changed the text", async () => {
  const { draft, colleagueTakesOffline } = openEntry(start);
  colleagueTakesOffline();
  draft.change("en/title", "Gardening for all");
  expect(await draft.save()).toBe(true);
  expect(draft.read()).toMatchObject({ news: null, step: { did: "unpublish", by: "Wren" } });
  draft.dismissStep();
  expect(draft.read().step).toBeNull();
});

it("retracts a new title even if the first save was accepted without an answer", async () => {
  const { draft, loseNextAnswer, now } = openEntry({ shared: {}, en: {}, fr: {} }, { isNew: true });
  loseNextAnswer();
  draft.write("title", "en", "Withdrawn");
  expect(await draft.save()).toBe(false);
  draft.write("title", "en", null);
  expect(draft.isUnsaved).toBe(true);
  expect(await draft.save()).toBe(true);
  expect(now().en).toEqual({ title: null });
  expect(draft.isUnsaved).toBe(false);
});

it("leaves a cancelled draft absent if the first save never arrived", async () => {
  const { draft, disconnect, read } = openEntry({ shared: {}, en: {}, fr: {} }, { isNew: true });
  disconnect();
  draft.write("title", "en", "Withdrawn");
  expect(await draft.save()).toBe(false);
  draft.write("title", "en", null);
  expect(await draft.save()).toBe(true);
  expect(read().state).toBeNull();
  expect(draft.read().error).toBeNull();
});
