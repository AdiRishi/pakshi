import type { Json } from "@repo/definition/wire";
import type { Actor } from "@repo/module/site";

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

/** With a hyphen, nobody takes it for one of Pakshi's own. */
const isItsOwn = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u;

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
  const all = Object.entries(modules).map(([name, module]) => {
    const { id, package: from, options } = partsOf(module);
    return [name, { id, package: from, options }] as const;
  });
  const ids = all.map(([, { id }]) => id);
  const common = ids.find((id) => !isItsOwn.test(id));
  if (common !== undefined)
    throw new Error(
      `The module "${common}" needs an ID of its own, with a hyphen, such as "acme-reviews".`,
    );
  const pakshis = ids.find((id) => id.startsWith("pakshi-"));
  if (pakshis !== undefined)
    throw new Error(
      `The module "${pakshis}" can't begin with "pakshi-", because Pakshi's own tables do. Begin the ID with your own name.`,
    );
  const twice = ids.find((id, place) => ids.indexOf(id) !== place);
  if (twice !== undefined)
    throw new Error(`The module "${twice}" is there twice. A site can have it once.`);
  return Object.fromEntries(all);
}

/** The site only has the types of a contract, so the Runtime says if it doesn't know a name. */
const clientOf = (scope: Scope, id: string) =>
  new Proxy(
    {},
    {
      get: (_, name) =>
        // Whoever awaits an object looks for this one.
        typeof name === "symbol" || name === "then"
          ? undefined
          : (input: { readonly [name: string]: Json } = {}) =>
              // SAFETY: `ModuleClient` has checked the name and the input against the contract.
              scope.ask(`${id}.${name}` as never, input as never),
    },
  );

export const modulesClient = (scope: Scope) =>
  Object.fromEntries(
    Object.entries(scope.definition.modules ?? {}).map(([name, { id }]) => [
      name,
      clientOf(scope, id),
    ]),
  );
