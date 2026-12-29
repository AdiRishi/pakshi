import type { Json } from "@repo/definition/wire";
import type { Actor, JsonObject } from "@repo/module/site";

import type { Decoded } from "../data/decode.ts";
import type { StudioFiles } from "../define-site.ts";
import type { Scope } from "../scope.ts";

/**
 * A contract, as far as a site has to know. It names no type of Effect: the author has a version of
 * their own, and the compiler would take the two for different things.
 */
export interface AnyContract {
  readonly id: string;
  readonly operations: object;
}

type StaffGrant<Operation> = Operation extends { who: { staff: { can: infer P } } } ? P : never;

/** The module's own grants, independent of the name chosen by the site. */
export type ModulePermissionOf<C extends AnyContract> = Extract<
  StaffGrant<C["operations"][keyof C["operations"]]>,
  `${C["id"]}.${string}`
>;

/** A module by another author, for `modules` in `defineSite`. */
export interface AddedModule<One extends AnyContract = AnyContract> {
  /** The ID of its contract. */
  readonly id: string;
  /**
   * Only for the compiler: what the site can ask it for. It has a name and is no symbol, because the
   * package of the author can have a `pakshi` of its own, whose symbols are others.
   */
  readonly "~contract"?: One;
}

/** What the author says about it, for the site that adds it. */
export interface AddedModuleParts {
  readonly id: string;
  /** The package that has its part for the Runtime, as "./runtime" in its `exports`. */
  readonly package: string;
  /** What the site chose. The module finds it with `optionsOf`. */
  readonly options: Json;
  readonly studio?: StudioFiles;
  readonly permissions?: Readonly<Record<string, string>>;
}

export const addedModuleFrom = <One extends AnyContract>(
  parts: AddedModuleParts,
): AddedModule<One> => parts;

const partsOf = (module: AddedModule) =>
  // SAFETY: Only `addedModuleFrom` makes one.
  module as AddedModuleParts;

type Asked<Operation> = Operation extends {
  readonly input: { readonly Encoded: infer Input };
  readonly output: { readonly Encoded: infer Output };
}
  ? (...input: {} extends Input ? [input?: Input] : [input: Input]) => Promise<Decoded<Output>>
  : never;
/** What the Runtime takes from the code of a site, for one of the two. Staff ask in Studio. */
interface TakenFrom {
  readonly visitor: { readonly visitor: true };
  readonly business:
    | { readonly visitor: true }
    | { readonly business: true }
    | { readonly staff?: never; readonly public?: never; readonly modules?: never };
}
/** Whether `site.modules` has it for the visitor, or `site.system.modules` for the business. */
type IsFor<Operation, A extends Actor> = Operation extends { readonly who: TakenFrom[A] }
  ? true
  : false;

/** Asks a module for what its contract describes. */
export type ModuleClient<Module, A extends Actor> =
  Module extends AddedModule<infer One>
    ? {
        readonly [
          Name in keyof One["operations"] as IsFor<One["operations"][Name], A> extends true
            ? Name
            : never
        ]: Asked<One["operations"][Name]>;
      }
    : never;

/** The modules by the names that the site gave them. */
export interface AddedModules {
  readonly [name: string]: AddedModule;
}

export function modulePages(modules: AddedModules) {
  return Object.values(modules).flatMap((module) => {
    const { id, studio = {} } = partsOf(module);
    return Object.entries(studio).map(([name, { label, needs }]) => {
      if (!name || name.includes("/"))
        throw new Error(
          `Give each Studio page of ${id} a name without a slash, such as "calendar".`,
        );
      return { name: `${id}/${name}`, label, needs };
    });
  });
}

export function modulesDefinition(modules: AddedModules) {
  return Object.fromEntries(
    Object.entries(modules).map(([name, module]) => {
      const { id, package: from, options, permissions } = partsOf(module);
      return [name, { id, package: from, options, ...(permissions && { permissions }) }];
    }),
  );
}

/** The site only has the types of a contract, so the Runtime says if it doesn't know a name. */
const clientOf = (scope: Scope, module: AddedModuleParts) =>
  new Proxy(
    {},
    {
      get: (_, name) =>
        // Whoever awaits an object looks for this one.
        typeof name === "symbol" || name === "then"
          ? undefined
          : (input: JsonObject = {}) => scope.ask({ module, operation: name }, input),
    },
  );

export const modulesClient = (scope: Scope) =>
  Object.fromEntries(
    Object.entries(scope.definition.modules ?? {}).map(([name, module]) => [
      name,
      clientOf(scope, module),
    ]),
  );
