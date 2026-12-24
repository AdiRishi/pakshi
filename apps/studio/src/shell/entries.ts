import type { GroupEntry, PageEntry, ScreenEntry, StudioEntry } from "@pakshi/staff";
import { createContext, use } from "react";

const EntriesContext = createContext<readonly StudioEntry[]>([]);

export const EntriesProvider = EntriesContext;

export type Place = ScreenEntry | PageEntry;

/** What this member can open. The Runtime decides, so nothing here checks a permission. */
export const useEntries = () => use(EntriesContext);

export function placesIn(entries: readonly StudioEntry[]): readonly Place[] {
  return entries.flatMap((entry) => (entry.type === "group" ? entry.entries : [entry]));
}

const inside = (pathname: string, address: string) =>
  pathname === address || pathname.startsWith(address + "/");

/** The entry that a path belongs to. */
export function placeAt(entries: readonly StudioEntry[], pathname: string) {
  return placesIn(entries).find(({ address }) => inside(pathname, address));
}

/** The first entry below a path that has no screen of its own, such as `/store`. */
export function placeBelow(entries: readonly StudioEntry[], pathname: string) {
  return placesIn(entries).find(({ address }) => pathname === "/" || inside(address, pathname));
}

/** The group a path belongs to, if it has more than one entry. */
export function groupAt(entries: readonly StudioEntry[], pathname: string) {
  return entries.find(
    (entry): entry is GroupEntry =>
      entry.type === "group" &&
      entry.entries.length > 1 &&
      entry.entries.some(({ address }) => inside(pathname, address)),
  );
}

/** Tells one screen whether it can link to another. */
export function useOpens() {
  const entries = useEntries();
  return (address: string) => placeAt(entries, address) !== undefined;
}
