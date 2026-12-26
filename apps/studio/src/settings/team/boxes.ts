import type { Permission } from "@repo/definition";

import type { Choice } from "./data.ts";

/** It, and everything that somebody has who has it. */
function withWhatComes(choices: readonly Choice[], name: Permission): ReadonlySet<Permission> {
  const all = new Set<Permission>();
  const add = (one: Permission) => {
    if (all.has(one)) return;
    all.add(one);
    choices.find((choice) => choice.name === one)?.comesWith.forEach(add);
  };
  add(name);
  return all;
}

/** Ticks a permission with what comes with it, or takes it away with everything that needs it. */
export function tick(
  choices: readonly Choice[],
  can: readonly Permission[],
  { name, isOn }: { readonly name: Permission; readonly isOn: boolean },
): readonly Permission[] {
  if (isOn) return [...new Set([...can, ...withWhatComes(choices, name)])];
  return can.filter((one) => !withWhatComes(choices, one).has(name));
}

export const groupNames = [
  "payments",
  "orders",
  "products",
  "people",
  "website",
  "records",
  "own",
  "settings",
] as const;
export type GroupName = (typeof groupNames)[number];

export interface BoxGroup {
  readonly name: GroupName;
  readonly choices: readonly Choice[];
  /** The same for single parts of it, such as one collection of the website. */
  readonly parts: readonly Choice[];
}

/** The groups that this site has, in the order of the menu, with money first. */
export function groupsOf(
  choices: readonly Choice[],
  /** The names of the records and forms. */
  lists: ReadonlySet<string>,
): readonly BoxGroup[] {
  const ofWebsite = withWhatComes(choices, "website.publish");
  const groupOf = ({ name }: Choice): GroupName => {
    const part = name.slice(0, name.indexOf("."));
    if (part === "prices" || part === "stock") return "products";
    const known = groupNames.find((group) => group === part);
    if (known) return known;
    if (ofWebsite.has(name)) return "website";
    return lists.has(part) ? "records" : "own";
  };
  return groupNames.flatMap((name) => {
    const all = choices.filter((choice) => groupOf(choice) === name);
    const isPart = (choice: Choice) => name === "website" && !choice.name.startsWith("website.");
    return all.length
      ? [{ name, choices: all.filter((one) => !isPart(one)), parts: all.filter(isPart) }]
      : [];
  });
}
