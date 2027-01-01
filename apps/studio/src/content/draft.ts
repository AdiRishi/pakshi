import {
  divideWords,
  fieldIn,
  type FieldDefinition,
  type Fields,
  hasOwnWords,
  idsWithin,
  isTranslated,
  onlyItems,
  onlyWords,
  startOf,
  valueIn,
  wordsById,
  wordsKeyOf,
  wordsPutBack,
} from "@repo/definition";
import { type Json } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";

import type { Answer, Question } from "../api.ts";
import { applyChange, type Change } from "../fields/change.ts";
import type { Values } from "../fields/values.ts";
import { joinItems } from "../saving/join-items.ts";
import { clashesOf, isSame, unsaved } from "../saving/merge.ts";

export type Opened = Answer<"content.open">;
export type EntryState = Answer<"content.save_draft">;
export type Seo = Opened["languages"][number]["seo"];

/**
 * All languages of an entry in one flat list. `fr/title` is a text of one language, `shared/photo`
 * what all of them share, and `fr/` what search engines get in one language. Of sections that the
 * languages share, each with words of its own, `shared/sections` has the items, and `fr/sections`
 * only what is French in them.
 */
export const shared = "shared";
export const keyFor = (fields: Fields, name: string, language: string) => {
  const field = fields[name];
  return `${field && isTranslated(field) ? language : shared}/${name}`;
};
export const seoKey = (language: string) => `${language}/`;
export const partsOf = (key: string) => {
  const at = key.indexOf("/");
  return { language: key.slice(0, at), name: key.slice(at + 1) };
};

const byName = (name: string) => name;

/** The parts of a value that one language has in a field, by `keyFor`. `before` has all of them. */
export function partsIn(
  fields: Fields,
  name: string,
  language: string,
  value: Json,
  before: Values = {},
): Values {
  const field = fields[name];
  if (!field || !hasOwnWords(field)) return { [keyFor(fields, name, language)]: value };
  const key = `${language}/${name}`;
  const { shared: items, own } = divideWords(field, value, byName, before[key]);
  return { [`${shared}/${name}`]: items, [key]: own };
}

/** What one language says in a field, as its editor and the site's pages read it. */
export function readIn(fields: Fields, all: Values, name: string, language: string): Json {
  const field = fields[name];
  const value = all[keyFor(fields, name, language)] ?? null;
  if (!field || !hasOwnWords(field)) return value;
  const kept = {
    shared: { [name]: value },
    own: { [wordsKeyOf(name)]: all[`${language}/${name}`] ?? [] },
  };
  return valueIn(field, name, kept, byName) ?? null;
}

export const startOfDraft = (
  fields: Fields,
  languages: readonly string[],
  initial = startOf,
): Values =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([field, definition]) =>
      languages.flatMap((language) =>
        Object.entries(partsIn(fields, field, language, initial(fieldIn(definition, language)))),
      ),
    ),
  );

export function flatten(fields: Fields, { languages }: Pick<Opened, "languages">): Values {
  return Object.fromEntries(
    languages.flatMap(({ language, values, seo }): [string, Json][] => [
      ...Object.keys(fields).flatMap((name) =>
        Object.entries(partsIn(fields, name, language, values[name] ?? null)),
      ),
      [seoKey(language), seo],
    ]),
  );
}

type Submission = Omit<Question<"content.save_draft">, "collection" | "id">;

interface Options {
  readonly open: () => Promise<Opened>;
  readonly save: (input: Submission) => Promise<EntryState>;
  readonly fields: Fields;
  /** What the fields start with, for an entry that nobody has saved yet. */
  readonly start: Values;
  readonly firstLanguage: string;
  /** Tells whoever shows this entry elsewhere, such as in its list. */
  readonly onSaved: (state: EntryState) => void;
}

export interface Snapshot {
  /** What the Runtime has, by `keyFor`. */
  readonly saved: Values;
  /** What somebody wrote since. */
  readonly edits: Values;
  /** `null` until somebody saves it for the first time. */
  readonly state: EntryState | null;
  /** The revision before this editor's uninterrupted sequence of draft saves. */
  readonly baseRevision: string | null;
  readonly isSaving: boolean;
  /** Why the last try didn't save. Nothing is lost, and the next change tries again. */
  readonly error: Error | null;
  /** What a colleague and this person both changed. Nothing is saved until this person has chosen. */
  readonly clash: { readonly by: string | null; readonly keys: readonly string[] } | null;
  /** What a colleague changed since this person last looked, as it was before. */
  readonly news: { readonly by: string | null; readonly before: Values } | null;
  /** What a colleague did meanwhile with where it stands, such as taking it offline. */
  readonly step: EntryState["lastStep"];
}

/** Whether a colleague has deleted it. */
export const isGone = (error: Error | null) =>
  error instanceof StaffRefusal && error.code === "not_found";

/** Waits this long after the last key, so that a sentence isn't saved letter by letter. */
const pause = 1_000;

/**
 * An entry while somebody writes in it. It saves by itself, one save after the other, and keeps what
 * a colleague saved in the meantime.
 */
export class Draft {
  readonly #options: Options;
  readonly #listeners = new Set<() => void>();
  readonly #restoring = new Set<string>();
  #now: Snapshot;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #saving: Promise<boolean> | undefined;
  /** Sent without an answer. The Runtime may have saved it, so it can come back from there. */
  #inDoubt: Values[] = [];
  /** A save got no answer, so the page is read before anything else is sent. */
  #isUnsure = false;
  /** This person kept theirs, and what comes back with that is only known to the Runtime. */
  #hasKeptMine = false;

  constructor(options: Options, opened: Opened | null) {
    this.#options = options;
    this.#now = {
      saved: opened ? flatten(options.fields, opened) : {},
      edits: opened ? {} : options.start,
      state: opened?.state ?? null,
      baseRevision: opened?.state?.revision ?? null,
      isSaving: false,
      error: null,
      clash: null,
      news: null,
      step: null,
    };
  }

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly read = () => this.#now;

  #set(change: Partial<Snapshot>) {
    if (change.edits)
      for (const key of this.#restoring) if (!(key in change.edits)) this.#restoring.delete(key);
    this.#now = { ...this.#now, ...change };
    for (const listener of this.#listeners) listener();
  }

  get isUnsaved() {
    if (this.#isUnsure) return true;
    const { edits, saved, state } = this.#now;
    // The values that an entry starts with are nothing that somebody wrote.
    const written = state === null ? withoutStart(edits, this.#options.start) : edits;
    return Object.keys(unsaved(written, saved)).length > 0;
  }

  readonly change = (key: string, change: Change) => {
    const { saved, edits } = this.#now;
    const value = applyChange(change, key in edits ? edits[key] : saved[key]);
    this.#restoring.delete(key);
    this.#set({ edits: { ...edits, [key]: value } });
    if (this.#now.clash) return;
    this.#saveIn(pause);
  };

  /** Changes a field as one language has it. */
  readonly write = (name: string, language: string, change: Change) => {
    const { saved, edits } = this.#now;
    const { fields } = this.#options;
    const all = { ...saved, ...edits };
    const value = applyChange(change, readIn(fields, all, name, language));
    const parts = Object.entries(partsIn(fields, name, language, value, all));
    // Whoever writes a word hasn't touched the list around it, which a colleague may be changing.
    for (const [key, part] of parts)
      if (parts.length === 1 || JSON.stringify(part) !== JSON.stringify(all[key]))
        this.change(key, part);
  };

  /**
   * Takes over what an earlier text had under a key. An item that comes back with it brings the words
   * of every language.
   */
  readonly putBack = async (key: string, from: Values) => {
    if (this.isUnsaved && !(await this.save())) return;
    const { saved, edits } = this.#now;
    const { language, name } = partsOf(key);
    const field = this.#options.fields[name];
    const all = { ...saved, ...edits };
    this.change(key, from[key] ?? null);
    this.#restoring.add(key);
    if (language === shared && field && hasOwnWords(field)) {
      for (const other of Object.keys(from)) {
        if (other === key || partsOf(other).name !== name) continue;
        const words = wordsPutBack(
          field,
          { shared: all[key], own: all[other] },
          { shared: from[key], own: from[other] },
          byName,
        );
        if (!isSame(words, all[other])) this.change(other, words);
      }
    }
    // A second Put back can arrive before the usual autosave delay.
    await this.save();
  };

  #saveIn(milliseconds: number) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.save().catch(reportError);
    }, milliseconds);
  }

  /**
   * Saves everything that isn't saved yet, also what somebody writes while it does. `false` if
   * something is in the way.
   */
  readonly save = async ({ isForced = false } = {}): Promise<boolean> => {
    clearTimeout(this.#timer);
    for (;;) {
      if (!this.#saving) {
        if (this.#now.clash) return false;
        // A page that nobody has saved yet can be published as it is.
        const isKnown = this.#now.state !== null || !isForced;
        if (!this.isUnsaved && isKnown) return true;
        this.#saving = this.#send().finally(() => {
          this.#saving = undefined;
        });
      }
      if (!(await this.#saving)) return false;
    }
  };

  async #send(): Promise<boolean> {
    const edits = unsaved(this.#now.edits, this.#now.saved);
    const { open, save } = this.#options;
    this.#set({ isSaving: true, error: null });
    if (this.#isUnsure) return this.#meet();
    try {
      for (const input of this.#plan(edits)) {
        const revision = this.#now.state?.revision ?? null;
        this.#inDoubt.push(input.edits);
        this.#accept(input.edits, await save({ revision, ...input.question }));
      }
      if (this.#hasKeptMine) {
        this.#take(await open(), true);
        this.#hasKeptMine = false;
      }
      this.#set({ isSaving: false });
      return true;
    } catch (error) {
      const code = error instanceof StaffRefusal ? error.code : undefined;
      // The Runtime has a new entry already if the answer to its first save got lost.
      if (code === "condition" || (code === "duplicate" && this.#now.state === null))
        return this.#meet();
      this.#isUnsure = !(error instanceof StaffRefusal);
      this.#set({
        isSaving: false,
        error: error instanceof Error ? error : new Error(String(error)),
      });
      return false;
    }
  }

  /** One call for each language, and what they share goes with the first. */
  #plan(edits: Values) {
    const byLanguage = new Map<string, [string, Json][]>();
    for (const [key, value] of Object.entries(edits)) {
      const { language } = partsOf(key);
      const at = language === shared ? "" : language;
      byLanguage.set(at, [...(byLanguage.get(at) ?? []), [key, value]]);
    }
    const now = { ...this.#now.saved, ...this.#now.edits };
    const common = byLanguage.get("") ?? [];
    byLanguage.delete("");
    if (!byLanguage.size) byLanguage.set(this.#options.firstLanguage, []);
    return [...byLanguage].map(([language, own], index) => {
      const all = index === 0 ? [...common, ...own] : own;
      const values = all.filter(([key]) => partsOf(key).name !== "");
      // SAFETY: Only the editor for search engines writes this key, and it gives a whole Seo.
      const seo = (Object.fromEntries(own)[seoKey(language)] ?? null) as
        | Question<"content.save_draft">["seo"]
        | null;
      return {
        edits: Object.fromEntries(all),
        question: {
          language,
          ...(all.some(([key]) => this.#restoring.has(key)) && { isRestore: true }),
          values: Object.fromEntries(
            values.map(([key]) => {
              const { name } = partsOf(key);
              return [name, readIn(this.#options.fields, now, name, language)];
            }),
          ),
          seo,
        },
      };
    });
  }

  /** What was sent is saved now. What somebody wrote meanwhile isn't. */
  #accept(sent: Values, state: EntryState) {
    const { saved, edits } = this.#now;
    this.#inDoubt = [];
    const still = Object.entries(edits).filter(
      ([key, value]) => !(key in sent) || !isSame(value, sent[key]),
    );
    this.#set({ saved: { ...saved, ...sent }, edits: Object.fromEntries(still), state });
    this.#options.onSaved(state);
  }

  /** The Runtime has another version. Reads it, and saves again if both can be kept. */
  async #meet(): Promise<boolean> {
    try {
      this.#take(await this.#options.open());
    } catch (error) {
      const absent = error instanceof StaffRefusal && error.code === "not_found";
      if (!absent || this.#now.state !== null) {
        this.#set({
          isSaving: false,
          error: error instanceof Error ? error : new Error(String(error)),
        });
        return false;
      }
    }
    this.#isUnsure = false;
    this.#inDoubt = [];
    this.#set({ isSaving: false });
    if (this.#now.clash || this.#now.error) return false;
    return this.isUnsaved ? this.#send() : true;
  }

  /** Takes in a newer version, and leaves what somebody is writing. */
  readonly receive = (opened: Opened, { isMine = false } = {}) => {
    // A save finds out by itself, and what it sends would look like somebody else's.
    if (this.#saving) return;
    this.#take(opened, isMine);
  };

  #take(opened: Opened, isMine = false) {
    const { state, saved, edits, clash, news, error } = this.#now;
    const theirs = flatten(this.#options.fields, opened);
    const last = opened.state?.lastStep;
    const isNew = state && last && !last.isYours && last.at !== state.lastStep?.at;
    const step = isNew && !isMine ? last : this.#now.step;
    // The same text, perhaps with new addresses for its files.
    if (opened.state && opened.state.revision === state?.revision) {
      this.#set({ saved: theirs, state: opened.state, step });
      return;
    }
    // It was read before the last save, so it isn't newer.
    if (state && (!opened.state || opened.state.updatedAt < state.updatedAt)) return;
    const isOwn = (key: string) => this.#inDoubt.some((sent) => isSame(sent[key], theirs[key]));
    const open = (clash?.keys ?? []).filter((key) => !isSame(theirs[key], edits[key]));
    const contradicted = clashesOf(saved, unsaved(edits, saved), theirs).filter(
      (key) => !isOwn(key),
    );
    // Sent, and then taken back. In a list, a colleague can have changed something else since.
    const undone = Object.keys(edits).filter(
      (key) => this.#sentAs(key) !== undefined && !isOwn(key) && isSame(edits[key], saved[key]),
    );
    const joined = this.#join([...contradicted, ...undone], theirs);
    const lost = this.#lostWords(theirs);
    const found = [...contradicted.filter((key) => !(key in joined)), ...Object.keys(lost)];
    // What somebody wrote and took back again is no change of theirs, unless the Runtime has it.
    const back = Object.entries(edits).filter(([key]) => isOwn(key));
    const mine = { ...unsaved(edits, saved), ...Object.fromEntries(back), ...joined, ...lost };
    const keys = [...new Set([...open, ...found])];
    const before = Object.entries({ ...saved, ...news?.before }).filter(
      ([key, value]) => !isOwn(key) && !keys.includes(key) && !isSame(value, theirs[key]),
    );
    const by = opened.state?.updatedBy ?? null;
    this.#inDoubt = [];
    this.#set({
      saved: theirs,
      edits: unsaved(mine, theirs),
      state: opened.state,
      baseRevision: opened.state?.revision ?? null,
      clash: keys.length ? { by, keys } : null,
      news: before.length && !isMine ? { by, before: Object.fromEntries(before) } : null,
      error: isGone(error) ? null : error,
      step,
    });
  }

  /** What was sent last under a key without an answer. */
  readonly #sentAs = (key: string) => this.#inDoubt.findLast((sent) => key in sent)?.[key];

  /** Lists that both changed, and that can be kept from both. */
  #join(keys: readonly string[], theirs: Values): Values {
    const { saved, edits } = this.#now;
    const { fields } = this.#options;
    return Object.fromEntries(
      keys.flatMap((key) => {
        const { language, name } = partsOf(key);
        const field = fields[name];
        if (field && hasOwnWords(field) && language !== shared)
          return this.#joinWords(field, name, key, theirs);
        if (field?.kind !== "list" && field?.kind !== "blocks") return [];
        const joined = joinItems({
          before: saved[key] ?? null,
          mine: edits[key] ?? null,
          theirs: theirs[key] ?? null,
          sent: this.#sentAs(key),
        });
        return joined ? [[key, joined]] : [];
      }),
    );
  }

  /**
   * The words of one language that both wrote. Whether an item stays is a question of what all
   * languages share, so the words of one that either took out wait for that.
   */
  #joinWords(
    field: FieldDefinition,
    name: string,
    key: string,
    theirs: Values,
  ): readonly [string, Json][] {
    const { saved, edits } = this.#now;
    const items = `${shared}/${name}`;
    const own = { ...saved, ...edits }[items] ?? null;
    const [mine, other] = [own, theirs[items]].map((all) => new Set(idsWithin(field, all, byName)));
    const gone = new Set(
      idsWithin(field, saved[items], byName).filter((id) => !mine?.has(id) || !other?.has(id)),
    );
    const isThere = (id: string) => !gone.has(id);
    const joined = joinItems({
      before: onlyWords(saved[key], isThere),
      mine: onlyWords(edits[key], isThere),
      theirs: onlyWords(theirs[key], isThere),
      sent: onlyWords(this.#sentAs(key), isThere),
    });
    if (!joined) return [];
    const inBoth = onlyItems(field, own, isThere, byName);
    const now = { shared: inBoth, own: joined };
    return [[key, wordsPutBack(field, now, { shared: own, own: edits[key] }, byName)]];
  }

  /**
   * The lists in which one of the two took an item out while the other wrote its words, which are
   * kept apart from it. They are as this person has them.
   */
  #lostWords(theirs: Values): Values {
    const { saved, edits } = this.#now;
    const now = { ...saved, ...edits };
    return Object.fromEntries(
      Object.entries(this.#options.fields).flatMap(([name, field]): [string, Json][] => {
        if (!hasOwnWords(field)) return [];
        const key = `${shared}/${name}`;
        const [mine, other] = [now, theirs].map(
          (all) => new Set(idsWithin(field, all[key], byName)),
        );
        const inEach = Object.keys(saved).filter(
          (one) => partsOf(one).name === name && one !== key,
        );
        const wordsIn = (all: Values) => inEach.map((one) => wordsById(all[one]));
        const [before, own, others] = [saved, now, theirs].map(wordsIn);
        const isWritten = (all: typeof before, id: string) =>
          all?.some((words, at) => !isSame(words.get(id) ?? null, before?.[at]?.get(id) ?? null));
        const isLost = idsWithin(field, saved[key], byName).some(
          (id) =>
            (!other?.has(id) && mine?.has(id) && isWritten(own, id)) ||
            (other?.has(id) && !mine?.has(id) && isWritten(others, id)),
        );
        return isLost ? [[key, now[key] ?? null]] : [];
      }),
    );
  }

  /** This person has looked at what their colleague changed. */
  readonly look = () => this.#set({ news: null });

  readonly dismissStep = () => this.#set({ step: null });

  /** After a publication or another step that answers with where the entry stands now. */
  readonly moveOn = (state: EntryState) => {
    this.#set({ state, baseRevision: state.revision });
    this.#options.onSaved(state);
  };

  readonly choose = (key: string, whose: "mine" | "theirs") => {
    const { clash, edits } = this.#now;
    if (!clash) return;
    if (whose === "mine") this.#hasKeptMine = true;
    const keys = clash.keys.filter((one) => one !== key);
    const { [key]: _, ...rest } = edits;
    this.#set({
      edits: whose === "mine" ? edits : rest,
      clash: keys.length ? { ...clash, keys } : null,
    });
    if (!keys.length) this.#saveIn(0);
  };

  readonly stop = () => clearTimeout(this.#timer);
}

const withoutStart = (edits: Values, start: Values): Values =>
  Object.fromEntries(Object.entries(edits).filter(([key, value]) => !isSame(value, start[key])));
