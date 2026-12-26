import type { SiteDefinition } from "../site/site.ts";

const colour = {
  fits: (text: string) => /^#[\da-f]{6}$/iu.test(text),
  rule: 'Write a colour as in "#b3261e".',
};
/** Names as CSS has them, and nothing that could end a style and begin another one. */
export const isFontNames = (text: string) => /^[\p{L}\d\s,"'_-]+$/u.test(text);

const font = {
  fits: (text: string) =>
    text.startsWith("/")
      ? /^\/[\w./@%-]+\.(?:woff2|woff|ttf|otf)$/iu.test(text)
      : isFontNames(text),
  rule: 'Write the path of a font file in public/, as in "/fonts/inter.woff2", or names as in CSS, such as "Georgia, serif".',
};
const colours = ["accent", "background", "text"] as const;
const fonts = ["font", "headingFont"] as const;

const names = { fits: isFontNames, rule: 'Write names as in CSS, such as "Georgia, serif".' };
const length = { fits: (text: string) => /^\d+px$/u.test(text), rule: 'Write it as in "8px".' };
const inEmails = [
  "background",
  "foreground",
  "muted",
  "mutedForeground",
  "primary",
  "primaryForeground",
  "border",
] as const;

/** These values go into the styles of Pakshi's pages and emails as they are. */
export const checkLook = ({
  pages: { look: ofPages = {} },
  look: ofEmails = {},
}: Pick<SiteDefinition, "pages" | "look">) =>
  [
    ...colours.map((name) => ({ at: `pages.look.${name}`, value: ofPages[name], ...colour })),
    ...fonts.map((name) => ({ at: `pages.look.${name}`, value: ofPages[name], ...font })),
    ...colours.map((name) => ({
      at: `pages.look.dark.${name}`,
      value: ofPages.dark?.[name],
      ...colour,
    })),
    ...inEmails.map((name) => ({ at: `look.${name}`, value: ofEmails[name], ...colour })),
    ...fonts.map((name) => ({ at: `look.${name}`, value: ofEmails[name], ...names })),
    { at: "look.radius", value: ofEmails.radius, ...length },
  ].flatMap(({ at, value, fits, rule }) =>
    value === undefined || fits(value) ? [] : [`${at} is "${value}". ${rule}`],
  );
