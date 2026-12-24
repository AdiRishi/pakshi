import type * as Content from "./types.ts";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };
type In = { readonly collection: string };
/**
 * Every top-level field the editor shows, including blank ones. A change is refused as
 * `changed` when the site's fields are different now.
 */
type Shown = In & { readonly fields: readonly string[] };
type Outdated = { readonly status: "changed" };
type Changes<Input> = Declares<Shown & Input, Content.Change | Outdated>;
type One = In & { readonly id: string; readonly locale: string };

/** The staff operations of the Content module, for clients that do not install the Runtime. */
export type ModuleOperations = {
  /** The languages and collections this release offers. */
  config: Declares<null, Content.ContentOptions>;
  list: Declares<In & Content.DraftQuery, Content.DraftPage>;
  get: Declares<One, Content.Draft | null>;
  history: Declares<One, readonly Content.Revision[]>;
  save: Changes<Content.Write>;
  publish: Changes<Content.Decision>;
  withdraw: Changes<Content.Decision>;
  schedule: Changes<Content.Schedule>;
  /** Cancels a scheduled publication. */
  cancel: Changes<Content.Decision>;
  restore: Changes<Content.Restore>;
  preview: Declares<
    Shown & Content.Decision,
    | ({ readonly status: "issued" } & Content.PreviewGrant)
    | { readonly status: "conflict" }
    | Outdated
  >;
};
