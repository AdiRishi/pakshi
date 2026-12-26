import type { SiteDefinition, SiteLook } from "@repo/definition";
import { palettesFor } from "@repo/pages";

/** Every value that an email needs, because mail programs know no variables and few defaults. */
export type Look = Required<SiteLook>;

/** Every computer has one of these, and Outlook takes Times where it knows none. */
const everywhere = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

type Site = Pick<SiteDefinition, "look" | "pages">;

/**
 * The look of the site's emails. What the stylesheet doesn't say comes from the look of Pakshi's own
 * pages, and is black on white if the site says nothing at all. A colour that is left out is one that
 * people can read on the others.
 */
export function lookOf({ look = {}, pages }: Site): Look {
  const { accent, background, text, font, headingFont } = pages.look ?? {};
  const { light } = palettesFor({
    background: look.background ?? background ?? "#ffffff",
    text: look.foreground ?? text ?? "#17181a",
    accent: look.primary ?? accent ?? look.foreground ?? text ?? "#17181a",
  });
  // A file of a font doesn't load in most mail programs.
  const named = [font, headingFont].map((names) => (names?.startsWith("/") ? undefined : names));
  const letters = look.font ?? named[0] ?? everywhere;
  return {
    background: light.background,
    foreground: light.text,
    muted: light.soft,
    mutedForeground: light.muted,
    primary: light.accent,
    primaryForeground: light.onAccent,
    border: light.rule,
    radius: "8px",
    ...look,
    font: letters,
    headingFont: look.headingFont ?? named[1] ?? letters,
  };
}

/** Of the emails to staff. */
export const pakshisLook = lookOf({ pages: {} });
