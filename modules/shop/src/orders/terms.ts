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

/** So many digits are enough to look for a phone number, and more of its last ones say no more. */
const [fewestDigits, mostDigits] = [4, 8];
const ofPhone = "tel:";
const digitsOf = (text: string) => text.replaceAll(/\D/gu, "");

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

/** What somebody typed: a number, an address, a part of a phone number, or the beginnings of names. */
export const orderTermsIn = (typed: string): readonly Term[] => {
  const text = typed.trim().toLowerCase();
  if (text.includes("@")) return [{ text, isStart: true }];
  if (/^#?[\d\s()+./-]+$/u.test(text)) {
    const digits = digitsOf(text);
    const number = { text: digits, isStart: false };
    if (digits.length < fewestDigits) return [number];
    // The end of a long one, because the country may be written in another way.
    const isLong = digits.length > mostDigits;
    const end = isLong ? digits.slice(-mostDigits) : digits;
    return [{ ...number, or: { text: ofPhone + end, isStart: !isLong } }];
  }
  return wordsOf(text, "en").map((word) => ({ text: word, isStart: !/^\d+$/u.test(word) }));
};
