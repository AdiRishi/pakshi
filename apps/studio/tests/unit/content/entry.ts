import type { Draft, EntryState, Opened } from "../../../src/content/draft.ts";
import type { Values } from "../../../src/fields/values.ts";

export type Submission = Parameters<ConstructorParameters<typeof Draft>[0]["save"]>[0];

export const stateAt = (number: number): EntryState => ({
  revision: String(number),
  draftRevision: String(number),
  published: [],
  changed: [],
  rewritten: [],
  lacking: [],
  scheduled: null,
  offline: null,
  publishedAt: null,
  review: null,
  problem: null,
  lastStep: null,
  updatedAt: number,
  updatedBy: "Olga",
});

const seo = { title: null, description: null, image: null };

export const opened = (state: EntryState | null, en: Values, fr: Values): Opened => ({
  state,
  languages: [
    { language: "en", values: en, seo, seoFromEntry: seo },
    { language: "fr", values: fr, seo, seoFromEntry: seo },
  ],
  addresses: [],
  tree: null,
  actions: [],
  described: {},
  titles: [],
});
