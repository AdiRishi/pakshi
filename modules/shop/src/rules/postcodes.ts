import { isNumber, type PlaceForm, tidyPostcode } from "@repo/addresses";
import { plainDigits } from "@repo/definition/values";

/*
 * The postcodes of a zone, each as one text: "400001" or "BT" is every postcode that begins so, and
 * "400001 - 400099" is all from the first to the last.
 */

const between = " - ";
/** "BT12" and "C1000", but not "K1A". */
const lettersAndNumber = /^(\p{L}+)(\d+)$/u;
const bare = (text: string) => text.replaceAll(/[ -]/gu, "");

/** Whether one can be the first and the other the last of a range. */
function isRange(first: string, last: string) {
  const [, letters, from] = lettersAndNumber.exec(first) ?? [];
  const [, sameLetters, to] = lettersAndNumber.exec(last) ?? [];
  if (letters !== undefined && letters === sameLetters) return Number(from) <= Number(to);
  return bare(first).length === bare(last).length && bare(first) <= bare(last);
}

/** What staff type for some postcodes of a country, as a zone keeps it. `null` if nobody can tell what it is. */
export function readPostcodes(form: PlaceForm, typed: string): string | null {
  const { postcode } = form;
  if (!postcode) return null;
  const text = plainDigits(typed).trim().toUpperCase().replaceAll(/\s+/gu, " ");
  const longest = bare(postcode.example).length;
  const readOne = (one: string) => {
    const whole = tidyPostcode(form, one);
    if (whole !== null) return whole;
    const isPart =
      /^[\p{L}\d]+(?:[ -][\p{L}\d]+)*$/u.test(one) &&
      bare(one).length < longest &&
      !(isNumber(postcode) && /\p{L}/u.test(one));
    return isPart ? one : null;
  };
  const readRange = (parts: readonly string[]) => {
    const [first, last, ...more] = parts.map((part) => readOne(part.trim()));
    return first && last && !more.length && isRange(first, last) ? first + between + last : null;
  };
  const spaced = text.split(/ (?:-|TO|À) | ?– ?/u);
  if (spaced.length > 1) return readRange(spaced);
  // "1000-001" is one postcode in Portugal, and "400001-400099" is many in India.
  return tidyPostcode(form, text) ?? readRange(text.split("-")) ?? readOne(text);
}

/** Whether a postcode, as the post writes it, is one of these. */
export function isAmong(postcode: string, postcodes: string) {
  const [first = "", last] = postcodes.split(between);
  // The district of a British postcode, which "LS1" names whole. "LS11" is another one.
  const [district = "", ...rest] = postcode.split(" ");
  const [, letters, from] = lettersAndNumber.exec(first) ?? [];
  const named = letters === undefined ? null : /^(\p{L}+)(\d+)/u.exec(district);
  if (last === undefined) {
    if (named && rest.length) return named[1] === letters && named[2] === from;
    return first === bare(first) ? bare(postcode).startsWith(first) : postcode.startsWith(first);
  }
  const [, , to] = lettersAndNumber.exec(last) ?? [];
  if (letters !== undefined && to !== undefined)
    return (
      named?.[1] === letters && Number(from) <= Number(named[2]) && Number(named[2]) <= Number(to)
    );
  const start = bare(postcode).slice(0, bare(first).length);
  return bare(first) <= start && start <= bare(last);
}
