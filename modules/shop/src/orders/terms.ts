import { wordsOf } from "@repo/search";
import type { SqlClient } from "effect/sql/SqlClient";

import type { Term } from "../finding/terms.ts";

interface Findable {
  readonly id: string;
  readonly number: number | null;
  readonly email: string;
  readonly name: string;
  readonly phone: string | null;
  readonly language: string;
}

/** So many digits are enough to look for a phone number. */
const fewestDigits = 4;
/** From so many on, they can begin with the code of a country, also without the plus. */
const mayHaveCode = 8;
/** No word and no address begins with it, so nobody finds a phone number by typing a name. */
const ofPhone = "+";
const digitsOf = (text: string) => text.replaceAll(/\D/gu, "");
/** The code of a country, as the ITU gives them out. No code is the beginning of another one. */
const countryCode = /^(?:1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|[2-689]\d{2})/u;
const withoutZeros = (digits: string) => digits.replace(/^0+/u, "");

/**
 * Each end of a phone number is a term, so that any part of it is the beginning of one. The country in
 * front of it can be written in many ways or be left out.
 */
const phoneTerms = (phone: string | null) => {
  const digits = digitsOf(phone ?? "");
  const ends = Math.max(0, digits.length - fewestDigits + 1);
  return Array.from({ length: ends }, (_, from) => ofPhone + digits.slice(from));
};

/** Writes down what staff find an order by: its number, and the address, name and phone of its buyer. */
export function writeOrderTerms(
  sql: SqlClient,
  { id, number, email, name, phone, language }: Findable,
) {
  const terms = new Set([
    ...(number === null ? [] : [String(number)]),
    email.toLowerCase(),
    ...wordsOf(name, language),
    ...phoneTerms(phone),
  ]);
  return [
    sql<object>`DELETE FROM shop_order_terms WHERE order_id = ${id}`,
    sql<object>`INSERT INTO shop_order_terms (term, order_id)
      SELECT value, ${id} FROM json_each(${JSON.stringify([...terms])})`,
  ];
}

/**
 * What a phone number can go on with after what somebody typed. The buyer can have written it with the
 * country or without, whichever of the two staff have in front of them.
 */
const partsOfPhone = (text: string): readonly Term[] => {
  const digits = digitsOf(text);
  const typed = withoutZeros(digits);
  const hasCode = /^\s*(?:\+|00)/u.test(text) || digits.length >= mayHaveCode;
  const parts = [typed, ...(hasCode ? [withoutZeros(typed.replace(countryCode, ""))] : [])];
  return parts
    .filter(({ length }) => length >= fewestDigits)
    .map((part) => ({ text: ofPhone + part, isStart: true }));
};

/** The number of an order, if that is what somebody typed. */
export const orderNumberIn = (typed: string) => {
  const digits = /^#?\s*(\d{1,15})$/u.exec(typed)?.[1];
  return digits === undefined ? null : Number(digits);
};

/** What somebody typed: a number, an address, a part of a phone number, or the beginnings of names. */
export const orderTermsIn = (typed: string): readonly Term[] => {
  const text = typed.trim().toLowerCase();
  if (text.includes("@")) return [{ text, isStart: true }];
  if (/^#\s*\d+$/u.test(text)) return [{ text: digitsOf(text), isStart: false }];
  if (/^[\d\s()+./-]+$/u.test(text) && /\d/u.test(text))
    return [{ text: digitsOf(text), isStart: false, or: partsOfPhone(text) }];
  const words = wordsOf(text, "en");
  // The beginning of an address that has a dot in it, such as "anna.brown".
  const address = words.length > 1 && !/\s/u.test(text) ? [{ text, isStart: true }] : [];
  return words.map((word) => ({ text: word, isStart: !/^\d+$/u.test(word), or: address }));
};
