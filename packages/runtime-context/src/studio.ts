import {
  Caller,
  defineModule,
  InvalidRelease,
  screen,
  staffOperation,
  type InvocationServices,
  type RuntimeModule,
  type StaffMember,
  type StaffOperation,
  type StudioEntry as Declared,
  type StudioPage,
  type StudioScreen,
} from "@pakshi/runtime";
import { Badges, StudioEntry } from "@repo/studio-contract";
import type * as Studio from "@repo/studio-contract/site";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { grantsFor } from "./grants.ts";
import type { LoadedModules } from "./modules.ts";

type Item = StudioScreen | StudioPage;
/** An entry, with the module whose permissions it names. */
interface Owned {
  readonly module: string;
  readonly item: Item;
}
export interface Place {
  readonly group: Extract<Declared, { type: "group" }> | null;
  readonly items: Owned[];
}

const addressOf = ({ module, item }: Owned) =>
  item.type === "page" ? `/pages/${module}/${item.name}` : item.address;

/** The operations of a module's pages, by the names the router looks up. */
export function pageOperations(studio: readonly Declared[]) {
  const operations: Record<string, StaffOperation> = {};
  for (const entry of studio.flatMap((item) => (item.type === "group" ? item.entries : [item])))
    if (entry.type === "page")
      for (const [name, operation] of Object.entries(entry.operations))
        operations[`${entry.name}.${name}`] = operation;
  return operations;
}

/** Lays out the navigation. A group stands where the first module that names it put it. */
export const layOut = Effect.fnUntraced(function* (
  modules: LoadedModules,
  order: readonly string[],
) {
  const places: Place[] = [];
  const groups = new Map<string, Place>();
  const addresses = new Set<string>();
  for (const module of order)
    for (const entry of modules.get(module)?.handlers.studio ?? []) {
      if (entry.type !== "group") places.push({ group: null, items: [{ module, item: entry }] });
      else {
        const known = groups.get(entry.name);
        const place = known ?? { group: entry, items: [] };
        if (!known) {
          groups.set(entry.name, place);
          places.push(place);
        }
        place.items.push(...entry.entries.map((item) => ({ module, item })));
      }
    }
  for (const owned of places.flatMap(({ items }) => items)) {
    const address = addressOf(owned);
    if (addresses.has(address))
      return yield* new InvalidRelease({
        message: `Two entries of Studio have the address ${address}. Rename or remove one of them.`,
      });
    addresses.add(address);
  }
  return places;
});

/** What one member may use. */
function access(modules: LoadedModules, staff: StaffMember) {
  return (module: string, declared: Pick<StaffOperation, "permission">) =>
    staff.owner ||
    (grantsFor(modules, module, declared)?.some((id) => staff.permissions.includes(id)) ?? true);
}

function describe(
  allows: ReturnType<typeof access>,
  owned: Owned,
): Studio.ScreenEntry | Studio.PageEntry {
  const { module, item } = owned;
  const { label, icon, badge } = item;
  const shown = {
    label,
    ...(icon && { icon }),
    address: addressOf(owned),
    badge: badge !== undefined,
  };
  if (item.type === "screen") return { type: "screen", ...shown };
  const { name, fields, filters, sorts, actions, operations, confirmDelete, empty } = item;
  const can = (operation: string) => {
    const declared = operations[operation];
    return declared !== undefined && allows(module, declared);
  };
  return {
    type: "page",
    ...shown,
    module,
    name,
    fields,
    filters,
    sorts,
    can: { create: can("create"), update: can("update"), delete: can("delete") },
    ...(confirmDelete && { confirmDelete }),
    ...(empty && { empty }),
    actions: actions.filter((action) => can(`run.${action.name}`)),
  };
}

const caller = Effect.flatMap(Caller, ({ staff }) =>
  staff ? Effect.succeed(staff) : Effect.fail(new Error("Only staff can open Studio.")),
);

/** Tells Studio, or any staff app, what this member can open. */
export const studioModule = (
  modules: () => LoadedModules,
  places: () => readonly Place[],
): RuntimeModule =>
  defineModule({
    name: "studio",
    options: Schema.Struct({}),
    make: () =>
      Effect.succeed({
        staff: {
          entries: staffOperation({
            permission: null,
            input: Schema.Null,
            output: Schema.Array(StudioEntry),
            run: Effect.fnUntraced(function* () {
              const allows = access(modules(), yield* caller);
              return places().flatMap(({ group, items }): readonly Studio.StudioEntry[] => {
                const entries = items
                  .filter(({ module, item }) => allows(module, item))
                  .map((owned) => describe(allows, owned));
                if (!group) return entries;
                const { name, label, icon } = group;
                return entries.length
                  ? [{ type: "group", name, label, ...(icon && { icon }), entries }]
                  : [];
              });
            }),
          }),
          badges: staffOperation({
            permission: null,
            input: Schema.Null,
            output: Badges,
            run: Effect.fnUntraced(function* () {
              const allows = access(modules(), yield* caller);
              const counts: Record<string, Effect.Effect<number, Error, InvocationServices>> = {};
              for (const owned of places().flatMap(({ items }) => items))
                if (owned.item.badge && allows(owned.module, owned.item))
                  counts[addressOf(owned)] = owned.item.badge;
              return yield* Effect.all(counts, { concurrency: "unbounded" });
            }),
          }),
        },
      }),
  });

/** The people who may use Studio. Their accounts are not part of any module. */
export const teamModule = defineModule({
  name: "team",
  options: Schema.Struct({}),
  permissions: {
    manage: {
      label: { en: "Manage the team", fr: "Gérer l'équipe" },
      help: {
        en: "Invite and remove people, and change their access.",
        fr: "Inviter et retirer des personnes, et modifier leurs accès.",
      },
    },
  },
  make: () =>
    Effect.succeed({
      studio: [
        screen("/team", {
          label: { en: "Team", fr: "Équipe" },
          icon: "people",
          permission: "manage",
        }),
      ],
    }),
});
