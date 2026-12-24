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
  type StaffRequest,
  type StudioEntry as Declared,
  type StudioGroup,
  type StudioPage,
  type StudioScreen,
} from "@pakshi/runtime";
import { Badges, StudioEntry } from "@repo/studio-contract";
import type * as Studio from "@repo/studio-contract/site";
import * as Cause from "effect/Cause";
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

/** What a module's pages answer, by the names the router looks up. */
export function pageHandlers(studio: readonly Declared[]) {
  const staff: Record<string, StaffOperation> = {};
  const staffHttp: Record<string, StaffRequest> = {};
  for (const entry of studio.flatMap((item) => (item.type === "group" ? item.entries : [item]))) {
    if (entry.type !== "page") continue;
    for (const [name, operation] of Object.entries(entry.operations))
      staff[`${entry.name}.${name}`] = operation;
    for (const [name, download] of Object.entries(entry.downloads))
      staffHttp[`${entry.name}.${name}`] = download;
  }
  return { staff, staffHttp };
}

const decodeEntry = Schema.decodeUnknownEffect(StudioEntry);

/** One entry that Studio cannot read would take the whole navigation away from staff. */
const check = Effect.fnUntraced(function* (module: string, entry: Declared) {
  const parts =
    entry.type === "group"
      ? [describeGroup(entry, []), ...entry.entries.map((item) => describe(all, { module, item }))]
      : [describe(all, { module, item: entry })];
  for (const part of parts)
    yield* Effect.mapError(decodeEntry(part), ({ message }) => {
      const name = part.type === "screen" ? part.address : part.name;
      return new InvalidRelease({
        message: `Studio cannot show the ${part.type} ${name} of ${module}. ${message}`,
      });
    });
});

/**
 * Lays out the navigation. A group stands where the first module that names it put it. One that
 * the Runtime uses itself, such as Activity, stays with the Runtime and starts with its entries.
 */
export const layOut = Effect.fnUntraced(function* (
  modules: LoadedModules,
  { site, runtime }: { readonly site: readonly string[]; readonly runtime: readonly string[] },
) {
  const groups = new Map<string, Place>();
  const place = Effect.fnUntraced(function* (names: readonly string[]) {
    const places: Place[] = [];
    for (const module of names)
      for (const entry of modules.get(module)?.handlers.studio ?? []) {
        yield* check(module, entry);
        if (entry.type !== "group") places.push({ group: null, items: [{ module, item: entry }] });
        else {
          const known = groups.get(entry.name);
          const shared = known ?? { group: entry, items: [] };
          if (!known) {
            groups.set(entry.name, shared);
            places.push(shared);
          }
          shared.items.push(...entry.entries.map((item) => ({ module, item })));
        }
      }
    return places;
  });
  const own = yield* place(runtime);
  const places = [...(yield* place(site)), ...own];
  const addresses = new Set<string>();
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

const all = () => true;

/** What one member may use. */
function access(modules: LoadedModules, staff: StaffMember) {
  return (module: string, declared: Pick<StaffOperation, "permission">) =>
    staff.owner ||
    (grantsFor(modules, module, declared)?.some((id) => staff.permissions.includes(id)) ?? true);
}

function describe(
  allows: (module: string, declared: Pick<StaffOperation, "permission">) => boolean,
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
  const { name, fields, filters, sorts, orderBy, actions, operations, confirmDelete, empty } = item;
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
    ...(orderBy && { orderBy }),
    ...(confirmDelete && { confirmDelete }),
    ...(empty && { empty }),
    can: { create: can("create"), update: can("update"), delete: can("delete") },
    actions: actions.filter((action) => can(`run.${action.name}`)),
  };
}

const describeGroup = (
  { name, label, icon }: Pick<StudioGroup, "name" | "label" | "icon">,
  entries: Studio.GroupEntry["entries"],
): Studio.GroupEntry => ({ type: "group", name, label, ...(icon && { icon }), entries });

const caller = Effect.flatMap(Caller, ({ staff }) =>
  staff ? Effect.succeed(staff) : Effect.fail(new Error("Only staff can open Studio.")),
);

const decodeCount = Schema.decodeUnknownEffect(Schema.Int);

/** Leaves out a count that fails, so that staff keep the others. */
const readCount = (address: string, badge: Effect.Effect<number, Error, InvocationServices>) =>
  badge.pipe(
    Effect.flatMap(decodeCount),
    Effect.map((count) => [[address, count] as const]),
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        console.error(`The count for ${address} failed: ${Cause.pretty(cause)}`);
        return [];
      }),
    ),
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
                return entries.length ? [describeGroup(group, entries)] : [];
              });
            }),
          }),
          badges: staffOperation({
            permission: null,
            input: Schema.Null,
            output: Badges,
            run: Effect.fnUntraced(function* () {
              const allows = access(modules(), yield* caller);
              const counts = yield* Effect.forEach(
                places().flatMap(({ items }) => items),
                (owned) =>
                  owned.item.badge && allows(owned.module, owned.item)
                    ? readCount(addressOf(owned), owned.item.badge)
                    : Effect.succeed([]),
                { concurrency: "unbounded" },
              );
              return Object.fromEntries(counts.flat());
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
