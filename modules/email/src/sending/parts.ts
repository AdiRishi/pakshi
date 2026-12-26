import { fitsFormat } from "@repo/definition/values";
import { isPlainLocalhost, type EmailPart, type SiteEmailPart } from "@repo/definition/wire";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { withAddresses } from "../writing/addresses.ts";

const invalid = (place: number, message: string) =>
  new Refusal({ code: "invalid", fields: [`parts.${place}`], message });

/** Only web addresses work in an email. Local development runs on HTTP. */
const address = Effect.fnUntraced(function* (written: string, place: number) {
  const url = URL.parse(written);
  if (
    !url ||
    !fitsFormat.url(written) ||
    (url.protocol !== "https:" && !isPlainLocalhost(url)) ||
    url.username ||
    url.password
  )
    return yield* invalid(place, "Use a whole HTTPS address without a username or password.");
  return url.href;
});

export const siteParts = Effect.fnUntraced(function* (parts: readonly SiteEmailPart[]) {
  const result: EmailPart[] = [];
  for (const [place, part] of parts.entries()) {
    if ("text" in part) {
      result.push({ text: withAddresses(part.text.replaceAll("\r\n", "\n").trim()) });
    } else if ("heading" in part) {
      if (!part.heading.trim()) return yield* invalid(place, "A heading needs text.");
      result.push(part);
    } else if ("button" in part) {
      const { label, url } = part.button;
      if (!label.trim()) return yield* invalid(place, "A button needs a label.");
      result.push({ button: { label, url: yield* address(url, place) } });
    } else {
      const { alt, url } = part.picture;
      result.push({ picture: { alt, url: yield* address(url, place) } });
    }
  }
  return result;
});
