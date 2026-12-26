import type { SiteDefinition, SiteLook } from "@repo/definition";
import { ifReadable, inkOn, isLight, isSeen, palettesFor } from "@repo/pages";

/** Every value that an email needs, because mail programs know no variables and few defaults. */
export interface Look extends Required<SiteLook> {
  /** Of a link in a text. */
  readonly link: string;
}

/** Every computer has one of these, and Outlook takes Times where it knows none. */
const everywhere = "system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif";

/** Mail programs drop a style with a quote in it, and only a name with a digit in front needs one. */
const lettersFrom = (names: string | undefined) =>
  [
    ...(names ?? "")
      .replaceAll(/["']/gu, "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => /^[\p{L}_-]/u.test(name)),
    everywhere,
  ].join(", ");

const white = "#ffffff";

type Site = Pick<SiteDefinition, "look" | "pages">;

/**
 * The look of the site's emails: what its stylesheet says, then the look of Pakshi's own pages, and
 * else black on white. An email is always light, because mail programs change dark ones in too many
 * ways, so a dark site gives it only its main colour, its corners and its letters. A colour that
 * nobody could read is replaced by one that they can.
 */
export function lookOf({ look = {}, pages }: Site): Look {
  const { accent, background, text, font, headingFont } = pages.look ?? {};
  const all: SiteLook = {
    ...(background && { background }),
    ...(text && { foreground: text }),
    ...(accent && { primary: accent }),
    ...look,
  };
  const { radius = "8px" } = all;
  const own = isLight(all.background ?? white) ? all : {};
  const primary =
    all.primary && isSeen(all.primary, own.background ?? white) ? all.primary : undefined;
  const { light } = palettesFor({
    ...(own.background && { background: own.background }),
    ...(own.foreground && { text: own.foreground }),
    ...(primary && { accent: primary }),
  });
  const { background: paper, text: ink, accent: link } = light;
  // The code to sign in stands on it in the colour of the text.
  const muted = own.muted && ifReadable(ink, own.muted) ? own.muted : light.soft;
  const quiet = [own.mutedForeground, light.muted].find(
    (colour) => ifReadable(colour, paper) && ifReadable(colour, muted),
  );
  const button = primary ?? link;
  // A file of a font doesn't load in most mail programs.
  const named = [font, headingFont].map((names) => (names?.startsWith("/") ? undefined : names));
  const letters = look.font ?? named[0];
  return {
    background: paper,
    foreground: ink,
    muted,
    mutedForeground: quiet ?? ink,
    primary: button,
    primaryForeground: ifReadable(own.primaryForeground, button) ?? inkOn(button),
    border: own.border ?? light.rule,
    link,
    radius,
    font: lettersFrom(letters),
    headingFont: lettersFrom(look.headingFont ?? named[1] ?? letters),
  };
}

/** Of the emails to staff. */
export const pakshisLook = lookOf({ pages: {} });
