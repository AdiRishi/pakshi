import type { EmailText } from "@repo/definition/wire";
import * as Predicate from "effect/Predicate";

/** Without the full stop or the bracket that follows an address in a sentence. */
const addresses = /(https?:\/\/[^\s<>"]*[^\s<>"'.,;:!?)\]])/u;

/**
 * Finds the addresses in what the site or its staff have written. `fill` puts the values into the
 * rest, so an address in a value isn't found. One with a value in it is no link either.
 */
export const withAddresses = (
  written: string,
  fill: (text: string) => string = (text) => text,
): EmailText =>
  written.split(addresses).map((piece, index) =>
    // `split` puts what the pattern found at every second place.
    index % 2 && !/[{}]/u.test(piece) ? { address: piece } : fill(piece),
  );

export const piecesOf = (text: EmailText) => (Predicate.isString(text) ? [text] : text);
export type Piece = ReturnType<typeof piecesOf>[number];

/** As it is read. */
export const plain = (text: EmailText) =>
  piecesOf(text)
    .map((piece) => (Predicate.isString(piece) ? piece : piece.address))
    .join("");
