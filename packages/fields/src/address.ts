import { type Address, placeIn } from "@repo/addresses";
import { AddressSchema } from "@repo/addresses/schema";
import { readAnywhere } from "@repo/addresses/world";
import type { Json } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { StoredValue } from "./stored/values.ts";

const nothing: Address = {
  name: "",
  line1: "",
  line2: "",
  city: "",
  region: "",
  postcode: "",
  country: "",
  phone: "",
};
/** The names of the parts, in the order in which people read them. */
export const partsOfAddress = Object.keys(nothing);

const readStored = Schema.decodeUnknownOption(Schema.Tuple([AddressSchema]));
/** An address as it is stored, or `null` if there is none. */
export const readAddress = (value: StoredValue): Address | null =>
  Option.match(readStored(value), { onNone: () => null, onSome: ([address]) => address });

const readGiven = Schema.decodeUnknownOption(AddressSchema, { onExcessProperty: "error" });

/**
 * An address that somebody sent, as it is stored: the postcode as the post writes it, and a region as
 * its code. One without anything in it is `null`, and `undefined` isn't an address.
 */
export function toAddress(value: Json): StoredValue | undefined {
  if (!Predicate.isObject(value) || Array.isArray(value)) return undefined;
  // Pakshi writes the lines, and whoever sends an address back as they read it sends them too.
  const { lines: _, ...parts } = value;
  const given = Option.getOrUndefined(readGiven({ ...nothing, ...parts }));
  if (!given) return undefined;
  const { place } = readAnywhere(placeIn(given));
  const address = { name: given.name.trim(), ...place, phone: given.phone.trim() };
  return Object.values(address).some(Boolean) ? [address] : null;
}

/** What is missing or wrong in an address, for its country. */
export const wrongPartsOf = (address: Address) => readAnywhere(placeIn(address)).wrong;
