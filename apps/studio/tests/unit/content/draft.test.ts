import type { Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { StaffCallFailed, StaffRefusal } from "@repo/staff-client";
import { expect, it, onTestFinished } from "vitest";

import { Draft, type EntryState } from "../../../src/content/draft.ts";
import { opened, stateAt, type Submission } from "./entry.ts";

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
  let review: EntryState["review"] = null;
  let lastStep: EntryState["lastStep"] = null;
  let { shared, en, fr } = first;
  let disconnected = false;
  const submitted: Submission[] = [];
  const state = () => ({ ...stateAt(number), updatedBy: savedBy, review, lastStep });
  const read = () =>
    opened(number > 0 ? state() : null, { ...shared, ...en }, { ...shared, ...fr });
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
  const submit = (input: Submission) => {
    submitted.push(input);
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
  onTestFinished(draft.stop);
  return {
    draft,
    submitted,
    disconnect: () => {
      disconnected = true;
    },
    read,
    colleagueSaves: (language: string, values: Entry) => save(language, values),
    sendBack: () => {
      number += 1;
      review = { kind: "sent_back", revision: "1", by: "Wren", at: number, note: "Add the date" };
    },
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

it("keeps unsaved text when Put back cannot reach the site", async () => {
  const { draft, disconnect, now, submitted } = openEntry(start);
  const key = "en/title";
  const earlier = { [key]: "The garden" };
  draft.change(key, "Gardening with children");
  disconnect();
  await draft.putBack(key, earlier);
  expect(draft.read().edits[key]).toBe("Gardening with children");
  expect(now().en["title"]).toBe("Gardening");

  await draft.putBack(key, earlier);
  expect(now().en["title"]).toBe("The garden");
  expect(submitted.at(-1)).toMatchObject({ revision: "2", isRestore: true });
});

it("marks each quick Put back as a restore and leaves typing grouped after a conflict", async () => {
  const { draft, colleagueSaves, submitted } = openEntry(start);
  const key = "fr/title";
  colleagueSaves("fr", { title: "Les plantes" });
  await draft.putBack(key, { [key]: "Les fleurs" });
  expect(draft.read().clash).toEqual({ by: "Olga", keys: [key] });
  draft.choose(key, "theirs");
  draft.change(key, "Les plantes du jardin");
  expect(await draft.save()).toBe(true);
  await Promise.all([
    draft.putBack(key, { [key]: "Le jardin" }),
    draft.putBack(key, { [key]: "Jardinage" }),
  ]);
  draft.change(key, "Jardinage en mai");
  expect(await draft.save()).toBe(true);
  expect(submitted.filter((input) => input.isRestore).map((input) => input.values.title)).toEqual([
    "Les fleurs",
    "Le jardin",
    "Jardinage",
  ]);
});

it("doesn't take a new address of the same picture for a change", async () => {
  const { draft, colleagueSaves, now } = openEntry(start);
  colleagueSaves("en", { photo: picture("beans", "/files/beans?signed=2"), price: 25 });
  draft.change("shared/photo", picture("peas", "/files/peas?signed=1"));
  expect(await draft.save()).toBe(true);
  expect(now().shared).toMatchObject({ photo: { $image: { id: "peas" } }, price: 25 });
});

it("submits both translations against successive revisions and the shared price once", async () => {
  const { draft, submitted } = openEntry(start);
  draft.change("en/title", "Garden club");
  draft.change("fr/title", "Club de jardinage");
  draft.change("shared/price", 30);
  expect(await draft.save()).toBe(true);
  expect(submitted.map(({ revision }) => revision)).toEqual(["1", "2"]);
  const titles = submitted.map(({ language, values }) => [language, values.title] as const);
  expect(Object.fromEntries(titles)).toEqual({ en: "Garden club", fr: "Club de jardinage" });
  const prices = submitted.flatMap(({ values }) => ("price" in values ? [values.price] : []));
  expect(prices).toEqual([30]);
});

it("keeps the edit without a text conflict when a reviewer sends the draft back", async () => {
  const { draft, sendBack, read, now } = openEntry(start);
  draft.change("en/title", "Gardening for all");
  sendBack();
  draft.receive(read());
  expect(draft.read()).toMatchObject({
    news: null,
    clash: null,
    state: { review: { kind: "sent_back", note: "Add the date" } },
  });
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
  const { draft, loseNextAnswer, submitted } = openEntry(
    { shared: {}, en: {}, fr: {} },
    { isNew: true },
  );
  loseNextAnswer();
  draft.change("en/title", "My long");
  expect(await draft.save()).toBe(false);
  draft.change("en/title", "My long article");
  expect(await draft.save()).toBe(true);
  expect(submitted).toMatchObject([
    { revision: null, values: { title: "My long" } },
    { revision: "1", values: { title: "My long article" } },
  ]);
});

it("continues an existing draft after the reply to an earlier edit is lost", async () => {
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

it("saves newer typing before reporting that the draft is up to date", async () => {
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
