import type { Answer } from "../../../api.ts";

export type Review = Answer<"staff.scope_review">;
type Listed = Review["people"][number]["collections"][number];
type Access = Listed["before"][number];
type Assigned = Extract<Access, { kind: "assignment" }>;

/** Which records of a collection a role opens. */
export type Reach =
  | { readonly kind: "every" }
  /** Every record that no assignment beside it names. */
  | { readonly kind: "others" }
  /** All that the directory has now and gets later. */
  | { readonly kind: "all"; readonly directory: string }
  | { readonly kind: "targets"; readonly directory: string; readonly targets: readonly string[] };

export type Right = (
  | { readonly isAction: false; readonly name: "read" | "edit" | "publish" }
  | { readonly isAction: true; readonly name: string }
) & { readonly before: boolean; readonly after: boolean };

export interface Difference {
  readonly reach: Reach;
  /** `null` if nothing opens these records. */
  readonly before: Pick<Access, "kind" | "role"> | null;
  readonly after: Pick<Access, "kind" | "role"> | null;
  readonly rights: readonly Right[];
}

const isAssigned = (access: Access): access is Assigned => access.kind === "assignment";
const placeOf = ({ directory, target }: Assigned) => JSON.stringify([directory, target]);

function rightsOf(before: Access | null, after: Access | null, actions: readonly string[]) {
  const has = (access: Access | null, name: string) => access?.actions.includes(name) ?? false;
  const known = (["read", "edit", "publish"] as const).map((name): Right => ({
    name,
    isAction: false,
    before: before?.[name] ?? false,
    after: after?.[name] ?? false,
  }));
  return [
    ...known.filter(({ name, before, after }) => name !== "publish" || before || after),
    ...actions.map((name): Right => ({
      name,
      isAction: true,
      before: has(before, name),
      after: has(after, name),
    })),
  ];
}

/**
 * What somebody can do with the records of a collection, before and after. A site role reaches every
 * record, so it also stands beside each assignment that takes its place or gives way to it. Targets
 * with the same role and rights on both sides come together.
 */
export function compareAccess(
  { before, after }: Listed,
  actions: readonly string[],
): readonly Difference[] {
  const siteBefore = before.find(({ kind }) => kind === "site") ?? null;
  const siteAfter = after.find(({ kind }) => kind === "site") ?? null;
  const assignedBefore = new Map(before.filter(isAssigned).map((one) => [placeOf(one), one]));
  const assignedAfter = new Map(after.filter(isAssigned).map((one) => [placeOf(one), one]));

  const groups = new Map<string, Difference>();
  for (const [place, { directory, target }] of [...assignedBefore, ...assignedAfter]) {
    const old = assignedBefore.get(place) ?? siteBefore;
    const next = assignedAfter.get(place) ?? siteAfter;
    const rights = rightsOf(old, next, actions);
    const key = JSON.stringify([
      directory,
      target === null,
      old && [old.kind, old.role],
      next && [next.kind, next.role],
      rights,
    ]);
    const { reach } = groups.get(key) ?? {};
    const known = reach?.kind === "targets" ? reach.targets : [];
    groups.set(key, {
      reach:
        target === null
          ? { kind: "all", directory }
          : { kind: "targets", directory, targets: [...new Set([...known, target])] },
      before: old,
      after: next,
      rights,
    });
  }
  const differences: Difference[] = [...groups.values()];
  const reachesAll = differences.some(({ reach }) => reach.kind === "all");
  if ((siteBefore || siteAfter) && !reachesAll)
    differences.push({
      reach: { kind: differences.length ? "others" : "every" },
      before: siteBefore,
      after: siteAfter,
      rights: rightsOf(siteBefore, siteAfter, actions),
    });
  return differences;
}

/** Every action that the review names for a collection, after those that the live site has. */
export const actionsIn = ({ people }: Review, collection: string, live: readonly string[]) => [
  ...new Set([
    ...live,
    ...people.flatMap(({ collections }) =>
      collections
        .filter((one) => one.collection === collection)
        .flatMap(({ before, after }) => [...before, ...after].flatMap(({ actions }) => actions)),
    ),
  ]),
];

/** Whether records open or close for somebody (`access`), or only what they can do there changes. */
export interface Outcome {
  readonly loses: "access" | "rights" | null;
  readonly gains: "access" | "rights" | null;
}

export function outcomeOf(differences: readonly Difference[]): Outcome {
  const rights = differences.flatMap((one) => one.rights);
  const kindOf = (changed: readonly Right[]) => {
    if (!changed.length) return null;
    return changed.some(({ name, isAction }) => name === "read" && !isAction) ? "access" : "rights";
  };
  return {
    loses: kindOf(rights.filter(({ before, after }) => before && !after)),
    gains: kindOf(rights.filter(({ before, after }) => after && !before)),
  };
}
