import type { SiteDefinition } from "@repo/definition";
import { chooseLanguage, ours } from "@repo/definition/texts";

import { forVisitors } from "../texts/index.ts";

/**
 * What everybody reads while the site's records are being restored, and its language. `site` is
 * `null` as long as nobody knows its languages, and then the visitor's own counts.
 */
export function sayClosed(
  acceptLanguage: string,
  site: Pick<SiteDefinition, "languages" | "texts"> | null,
) {
  const language = chooseLanguage(acceptLanguage, site ?? { languages: ours });
  return { text: forVisitors.in(language)("closed"), language: language.tag };
}
