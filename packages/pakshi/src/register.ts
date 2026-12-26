import type { SiteDefinition } from "./definition/site-definition.ts";
import type { Site } from "./site.ts";

/** `src/pakshi.gen.ts` puts the type of your site here, so that `<Form>` and `action` know it. */
export interface Register {}

/** What the site was made from, or any site where nothing is registered. */
export type RegisteredDefinition = Register extends { readonly site: Site<infer S> }
  ? S
  : SiteDefinition;
