import type { Json } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";

import {
  isBlank,
  readAddress,
  readFile,
  readImage,
  readObject,
  readRichText,
  type Values,
} from "../fields/values.ts";

/**
 * The part of a value that somebody chose. The address of a private file is another one each time,
 * and the words of a formatted text follow from it.
 */
export function chosen(value: Json | undefined): Json {
  if (value === undefined || isBlank(value)) return null;
  const image = readImage(value);
  if (image) return [image.id, image.alt];
  const file = readFile(value);
  if (file) return file.id;
  // Without its lines, which Pakshi writes when it is saved.
  const address = readAddress(value);
  if (address) return address;
  const text = readRichText(value);
  if (text) return chosen(text.document);
  if (Array.isArray(value)) return value.map(chosen);
  const object = readObject(value);
  if (!object) return value;
  return Object.fromEntries(
    Object.keys(object)
      .toSorted()
      .map((key) => [key, chosen(object[key])]),
  );
}

/** Whether two values mean the same to the person who wrote them. */
export const isSame = (one: Json | undefined, other: Json | undefined) =>
  JSON.stringify(chosen(one)) === JSON.stringify(chosen(other));

/** Leaves out the edits that say what is saved already. */
export const unsaved = (edits: Values, saved: Values): Values =>
  Object.fromEntries(Object.entries(edits).filter(([key, value]) => !isSame(value, saved[key])));

/**
 * The edits that a colleague's newer version contradicts: both changed the value since `before`, and
 * not to the same. Everything else can be kept from both.
 */
export const clashesOf = (before: Values, edits: Values, theirs: Values): readonly string[] =>
  Object.keys(edits).filter(
    (key) => !isSame(theirs[key], before[key]) && !isSame(theirs[key], edits[key]),
  );

interface Saved {
  readonly values: Values;
  readonly version: string;
}

interface Sending {
  /** What was saved when somebody began. */
  readonly saved: Values;
  readonly changes: Values;
  readonly version: string;
  readonly send: (version: string) => Promise<object>;
  /** Asks again, after somebody else saved in between. */
  readonly readAgain: () => Promise<Saved>;
  /** Whether what is saved now can still take the changes. Otherwise the refusal stands. */
  readonly isStill?: (theirs: Saved) => boolean;
}

/**
 * Saves changes, also over those of a colleague that they don't contradict. `false` if both changed
 * the same, and then nothing is saved.
 */
export async function saveOver({ saved, changes, version, send, readAgain, isStill }: Sending) {
  try {
    await send(version);
  } catch (error) {
    if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
    const theirs = await readAgain();
    if (isStill?.(theirs) === false) throw error;
    if (clashesOf(saved, changes, theirs.values).length) return false;
    await send(theirs.version);
  }
  return true;
}
