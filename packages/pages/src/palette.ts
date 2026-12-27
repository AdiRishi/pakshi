import type { SiteDefinition } from "@repo/definition";

type Look = NonNullable<SiteDefinition["pages"]["look"]>;
type Rgb = readonly [red: number, green: number, blue: number];

const black: Rgb = [0x17, 0x18, 0x1a];
const white: Rgb = [0xf4, 0xf5, 0xf6];
const paper = "#ffffff";
const night = "#141517";
const red: Rgb = [0xb4, 0x23, 0x18];

const parse = (colour: string): Rgb => {
  const at = (place: number) => Number.parseInt(colour.slice(place, place + 2), 16);
  return [at(1), at(3), at(5)];
};
const write = (colour: Rgb) =>
  `#${colour.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;

/** Relative luminance, as WCAG defines it. */
function luminance(colour: Rgb) {
  const [red, green, blue] = colour.map((part) => {
    const share = part / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0);
}

function contrast(one: Rgb, other: Rgb) {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].toSorted((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

const mix = (from: Rgb, to: Rgb, share: number): Rgb => [
  from[0] + (to[0] - from[0]) * share,
  from[1] + (to[1] - from[1]) * share,
  from[2] + (to[2] - from[2]) * share,
];

const steps = Array.from({ length: 21 }, (_, step) => step / 20);

/** The nearest colour on the way to `towards` that people can tell from the background. */
const readable = (colour: Rgb, towards: Rgb, background: Rgb, ratio: number) =>
  steps
    .map((share) => mix(colour, towards, share))
    // Rounded, because that is what the browser gets.
    .find((candidate) => contrast(parse(write(candidate)), background) >= ratio) ?? towards;

const strongest = (background: Rgb, ...candidates: readonly [Rgb, ...Rgb[]]) =>
  candidates.reduce((best, next) =>
    contrast(next, background) > contrast(best, background) ? next : best,
  );

/** The colours of a page, by what they are for. */
export interface Palette {
  readonly background: string;
  readonly text: string;
  readonly muted: string;
  /** The edge of something to fill in or press. */
  readonly edge: string;
  /** Between two parts of a page. */
  readonly rule: string;
  readonly soft: string;
  readonly onSoft: string;
  readonly dangerOnSoft: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly danger: string;
}

function paletteOn(
  background: string,
  { accent, text: chosen }: Pick<Look, "accent" | "text">,
): Palette {
  const behind = parse(background);
  const pureBlack: Rgb = [0, 0, 0];
  const pureWhite: Rgb = [255, 255, 255];
  const furthest = strongest(behind, pureBlack, pureWhite);
  // On a middle grey only pure black or white is readable.
  const text =
    chosen === undefined
      ? readable(strongest(behind, black, white), furthest, behind, 7)
      : readable(parse(chosen), furthest, behind, 4.5);
  const main = readable(accent === undefined ? text : parse(accent), text, behind, 4.5);
  const danger = readable(red, text, behind, 4.5);
  const soft = write(mix(behind, text, 0.05));
  const tint = parse(soft);
  const onSoft = readable(text, strongest(tint, pureBlack, pureWhite), tint, 4.5);
  return {
    background,
    text: write(text),
    muted: write(readable(mix(text, behind, 0.35), text, behind, 4.5)),
    edge: write(readable(mix(text, behind, 0.55), text, behind, 3)),
    rule: write(mix(behind, text, 0.13)),
    soft,
    onSoft: write(onSoft),
    dangerOnSoft: write(readable(danger, onSoft, tint, 4.5)),
    accent: write(main),
    onAccent: write(strongest(parse(write(main)), pureWhite, pureBlack)),
    danger: write(danger),
  };
}

/**
 * Makes the two palettes of a page. Whatever the site's code says, people can read it: a colour that
 * is too close to the background moves towards the text until it isn't.
 */
export function palettesFor(look: Look = {}) {
  const { background, dark } = look;
  const light = paletteOn(background ?? paper, look);
  if (dark) return { light, dark: paletteOn(dark.background, { ...look, ...dark }) };
  // Whoever chose one background has one site for everybody, whatever their device prefers.
  return { light, dark: background === undefined ? paletteOn(night, look) : light };
}

/** Whether black text is easy to read on it, so that a page with it is a light one. */
export const isLight = (background: string) => contrast(parse(background), [0, 0, 0]) >= 10;

/** A colour if people can read a text in it on the other one. */
export const ifReadable = (colour: string | undefined, background: string) =>
  colour !== undefined && contrast(parse(colour), parse(background)) >= 4.5 ? colour : undefined;

/**
 * Whether people see a button of this colour on the other one. Far less than a text needs, because
 * the yellow of a brand is seen on white, and a pale grey is not.
 */
export const isSeen = (colour: string, background: string) =>
  contrast(parse(colour), parse(background)) >= 1.35;

/** Black or white, whichever people can read on it. */
export const inkOn = (background: string) =>
  write(strongest(parse(background), [255, 255, 255], [0, 0, 0]));
