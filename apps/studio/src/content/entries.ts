import type { ContentConfig, ContentDraft, Fields, Values } from "@pakshi/staff";
import { z } from "zod/mini";

import { displayName } from "../format.ts";
import { decode, isBlank, sameInput, sameInputs, type Inputs } from "./inputs.ts";

const Title = z.catch(z.string(), "");
const titleNames = ["title", "name", "heading", "label"];

export function fieldLabel(name: string, field?: { label?: string }) {
  if (field?.label) return field.label;
  return displayName(name.replaceAll(/(?<=[a-z0-9])(?=[A-Z])/g, " ").toLowerCase());
}

export function collectionLabel(config: ContentConfig, collection: string) {
  return fieldLabel(collection, config.collections[collection]);
}

/** The site doesn't say which field names an entry, so this prefers the usual ones. */
export function titleOf(fields: Fields, data: Values) {
  const texts = Object.entries(fields).filter(([, field]) => field.type === "text");
  const [name] =
    texts.find(([key]) => titleNames.includes(key)) ??
    texts.find(([, field]) => field.type === "text" && !field.multiline) ??
    texts[0] ??
    [];
  return name === undefined ? "" : Title.parse(data[name]).trim();
}

export function firstDate(fields: Fields, data: Values) {
  const name = Object.keys(fields).find((key) => fields[key]?.type === "datetime");
  return name === undefined ? "" : Title.parse(data[name]);
}

export type State = "live" | "edited" | "draft" | "untranslated";

export function stateOf(fields: Fields, draft: ContentDraft, multilingual: boolean): State {
  const inputs = decode(fields, draft.data);
  if (draft.live) {
    return sameInputs(inputs, decode(fields, draft.live.data)) ? "live" : "edited";
  }
  const localized = Object.values(inputs).filter(({ field }) => field.localized);
  return multilingual && localized.length && localized.every(isBlank) ? "untranslated" : "draft";
}

export function changedFields(from: Inputs, to: Inputs) {
  return Object.keys(to).filter((name) => !sameInput(from[name], to[name]));
}

export interface Difference {
  name: string;
  /** Who moved this field away from the draft both people started with. */
  changedBy: "me" | "them" | "both";
}

export function compareDrafts(base: Inputs, mine: Inputs, theirs: Inputs): Difference[] {
  return changedFields(theirs, mine).map((name) => {
    if (sameInput(base[name], theirs[name])) return { name, changedBy: "me" };
    return { name, changedBy: sameInput(base[name], mine[name]) ? "them" : "both" };
  });
}

/**
 * Decides what a save does when someone else saved first. Translators often work side by side, and
 * saving another language moves an entry's version without touching this one, so a plain save may
 * retry. A publication never carries on by itself, because a colleague can withdraw an entry
 * without changing a word of it.
 */
export function settleConflict(
  fields: Fields,
  differences: readonly Difference[],
  publishing: boolean,
) {
  if (!differences.length) return publishing ? "review" : "adopt";
  const separate = differences.every(
    ({ name, changedBy }) => changedBy === "me" && fields[name]?.localized,
  );
  return separate && !publishing ? "retry" : "ask";
}

export function mergeDrafts(mine: Inputs, theirs: Inputs, keepMine: ReadonlySet<string>): Inputs {
  return Object.fromEntries(
    Object.entries(theirs).map(([name, input]) => [
      name,
      keepMine.has(name) ? (mine[name] ?? input) : input,
    ]),
  );
}

export interface TextChange {
  before: string;
  removed: string;
  added: string;
  after: string;
}

/** Narrows a long text to the words that changed, with a little of what surrounds them. */
export function describeTextChange(from: string, to: string): TextChange {
  const context = 40;
  const old = from.split(/(?<=\s)/u);
  const next = to.split(/(?<=\s)/u);
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (
    end < old.length - start &&
    end < next.length - start &&
    old.at(-1 - end) === next.at(-1 - end)
  ) {
    end++;
  }
  const before = old.slice(0, start).join("");
  const after = old.slice(old.length - end).join("");
  return {
    before: before.length > context ? `…${before.slice(-context)}` : before,
    removed: old.slice(start, old.length - end).join(""),
    added: next.slice(start, next.length - end).join(""),
    after: after.length > context ? `${after.slice(0, context)}…` : after,
  };
}
