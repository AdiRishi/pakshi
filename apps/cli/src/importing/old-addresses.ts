import type { NamedEntry } from "./read-folder.ts";

/**
 * Some old websites tell pages apart by capitals only, as in `/s?v=aB` and `/s?v=Ab`. For Pakshi these
 * are one address, so the first file keeps it. This says which ones are left out.
 */
export function withoutTwins(entries: readonly NamedEntry[]) {
  const owners = new Map<string, { readonly address: string; readonly file: string }>();
  const leftOut: string[] = [];
  const keep = (file: string, addresses: readonly string[]) =>
    addresses.filter((address) => {
      const key = address.toLowerCase();
      const owner = owners.get(key) ?? { address, file };
      owners.set(key, owner);
      // Two files with the very same address are a mistake, which the check finds.
      if (owner.file === file || owner.address === address) return true;
      leftOut.push(
        `${file}: ${address} is left out, because only the capitals tell it from ${owner.address} in ${owner.file}.`,
      );
      return false;
    });
  return {
    entries: entries.map(({ entry, ...named }): NamedEntry => {
      const of = <Written extends { readonly oldAddresses?: readonly string[] | undefined }>(
        written: Written,
      ) =>
        written.oldAddresses
          ? { ...written, oldAddresses: keep(named.file, written.oldAddresses) }
          : written;
      return {
        ...named,
        entry: {
          ...of(entry),
          ...(entry.translations && {
            translations: Object.fromEntries(
              Object.entries(entry.translations).map(([language, one]) => [language, of(one)]),
            ),
          }),
        },
      };
    }),
    leftOut,
  };
}
