import type { SiteDefinition } from "./definition/site-definition.ts";
import type { Site } from "./site.ts";

/**
 * `src/pakshi.gen.ts` registers your site for `<Form>` and `action`. To check Studio pages,
 * add `reports: typeof register | typeof sales` and `actions: typeof attend` in your own
 * declaration. Use the results of `site.report` and `site.action`.
 */
export interface Register {}

/** What the site was made from, or any site where nothing is registered. */
export type RegisteredDefinition = Register extends { readonly site: Site<infer S> }
  ? S
  : SiteDefinition;
