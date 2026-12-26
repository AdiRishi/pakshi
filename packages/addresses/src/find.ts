import type { Country } from "./country.ts";
import { world } from "./world.gen.ts";

/** Every country that has a code. */
export const countries: readonly string[] = Object.keys(world);

/** A code can come from anybody, so "constructor" is no country either. */
export const findCountry = (code: string): Country | undefined =>
  Object.hasOwn(world, code) ? world[code] : undefined;
