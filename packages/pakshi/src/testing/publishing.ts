import type { Json } from "@repo/definition/wire";
import type { ValueObject } from "@repo/module/site";
import type { createStaffClient } from "@repo/staff-client";

import { encodeFields } from "../data/encode.ts";
import { collectionOf, type Scope } from "../scope.ts";
import { formatTexts } from "./formatted-text.ts";

export interface Studio {
  readonly staff: ReturnType<typeof createStaffClient>;
  readonly settle: () => Promise<void>;
}

/** A product can have its opening stock counted between saving the draft and publishing it. */
export function publishing(scope: Scope, { staff, settle }: Studio) {
  const [firstLanguage] = scope.definition.languages;

  async function saveDraft(
    entry: { readonly collection: string; readonly id: string },
    language: string,
    values: { readonly [name: string]: Json },
    before: string | null,
    files: readonly File[] = [],
  ) {
    const draft = { ...entry, language, values, seo: null, revision: before };
    const { revision } = await staff.call("content.save_draft", draft, { files });
    return {
      id: entry.id,
      async publish() {
        await staff.call("content.publish", { ...entry, languages: [language], revision });
        await settle();
        return { id: entry.id };
      },
    };
  }

  async function prepare(
    collection: string,
    values: ValueObject,
    { language = firstLanguage, id: given }: { language?: string; id?: string } = {},
  ) {
    const { made, fields } = collectionOf(scope, collection);
    const files: File[] = [];
    const existing = made === "single" ? collection : given;
    const id = existing ?? crypto.randomUUID();
    const entry = { collection, id };
    const known = existing === undefined ? null : await staff.call("content.open", entry);
    const place = { name: collection, files };
    const encoded = encodeFields(fields, formatTexts(fields, values), place);
    return saveDraft(entry, language, encoded, known?.state?.revision ?? null, files);
  }

  const publish = async (...args: Parameters<typeof prepare>) => (await prepare(...args)).publish();
  return { saveDraft, prepare, publish };
}
