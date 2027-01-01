import { randomInt } from "node:crypto";

/** Without vowels no code is a word, and without digits no letter looks like one. */
const letters = "BCDFGHJKLMNPQRSTVWXZ";
const codeLength = 8;
export const newCode = () =>
  Array.from({ length: codeLength }, () => letters[randomInt(letters.length)]).join("");
export const readCode = (typed: string) => typed.toUpperCase().replaceAll(/[^A-Z]/gu, "");
