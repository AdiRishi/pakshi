import type { Country } from "./country.ts";

const split = (column = "") => column.split("~");

/** Every region with its names in all scripts that Google has. */
export function readRegions({ regions }: Country) {
  if (!regions) return [];
  const { codes, postcodes, translated = {} } = regions;
  const [keys = [], names = [], latin = []] = [regions.keys, regions.names, regions.latin].map(
    split,
  );
  const beginnings = split(postcodes);
  return split(codes).map((code, index) => {
    const written = keys[index] || code;
    const own = names[index] || written;
    return {
      code,
      /** What the post writes. */
      written,
      /** What people there call it. */
      own,
      latin: latin[index] || own,
      postcodes: beginnings[index] || undefined,
      translated: Object.entries(translated).map(
        ([language, column]) => [language, split(column)[index] ?? ""] as const,
      ),
    };
  });
}
