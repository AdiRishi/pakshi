import type { JsonObject } from "@repo/module/site";
import {
  type AddedModule,
  type AddedModuleParts,
  addedModuleFrom,
  type AnyContract,
  type ModulePermissionOf,
} from "pakshi/extension";

type Grants<C extends AnyContract> = [ModulePermissionOf<C>] extends [never]
  ? { readonly permissions?: never }
  : {
      /** A label for each of the module's staff permissions, as in { "acme-reviews.approve": "Approve reviews" }. */
      readonly permissions: Readonly<Record<ModulePermissionOf<C>, string>>;
    };

/**
 * What a site puts into `modules` of `defineSite`. Give it the type of your contract, so that the site
 * gets its operations with their types, and import that with `import type`: then the site's own code
 * has nothing of your module but this.
 *
 * ```ts
 * import type { reviews as contract } from "./contract.ts";
 *
 * export const reviews = (options: { about: string }) =>
 *   siteModule<typeof contract>({ id: "acme-reviews", package: "acme-reviews", options });
 * ```
 *
 * The site then asks `site.modules.reviews.list(...)` for the visitor, if `who` of the operation has
 * `visitor`, and `site.system.modules.reviews.list(...)` for the business. What `who` gives only to
 * staff or to other modules, its code can't ask for.
 */
export const siteModule = <One extends AnyContract>(
  parts: Grants<One> & {
    /** The ID of the contract. It is permanent, and has a hyphen, such as "acme-reviews". */
    readonly id: One["id"];
    /**
     * The name of your package. Its `exports` need "./runtime", whose default export is what
     * `defineModule` gives. For a module in the site's own folder, a name from `imports` in its
     * package.json, such as "#reviews".
     */
    readonly package: string;
    /** What the site chose. The module reads it with `optionsOf`. */
    readonly options?: JsonObject;
    /** Each key names a React page exported at "./studio/<key>" by this package. Its menu name is "<id>/<key>". */
    readonly studio?: NonNullable<AddedModuleParts["studio"]>;
  },
): AddedModule<One> => addedModuleFrom<One>({ ...parts, options: parts.options ?? {} });
