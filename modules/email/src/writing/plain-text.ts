import type { EmailPart, EmailRow } from "@repo/definition/wire";

import { plain } from "./addresses.ts";

const row = ([label, value]: EmailRow) => `${label}: ${value}`;

function textOf(part: EmailPart) {
  if ("heading" in part) return part.heading;
  if ("text" in part) return plain(part.text);
  if ("small" in part) return part.small;
  if ("picture" in part) return `${part.picture.alt}\n${part.picture.url}`;
  if ("button" in part) return `${part.button.label}\n${part.button.url}`;
  if ("link" in part) return `${part.link.label}\n${part.link.url}`;
  if ("code" in part) return part.code;
  if ("things" in part)
    return part.things
      .map(({ title, detail }) => (detail ? `${title}\n  ${detail}` : title))
      .join("\n");
  if ("table" in part)
    return [...part.table, ...(part.total ? [part.total] : [])].map(row).join("\n");
  return part.facts.map(([label, value]) => `${label}\n${value}`).join("\n\n");
}

/** The version for programs and people that want no design. It has every word of the other one. */
export const plainText = (parts: readonly EmailPart[]) => parts.map(textOf).join("\n\n");
