import type { SiteDefinition } from "../site/site.ts";

const colour = {
  fits: (text: string) => /^#[\da-f]{6}$/iu.test(text),
  rule: 'Write a colour as in "#b3261e".',
};
const font = {
  fits: (text: string) =>
    text.startsWith("/")
      ? /^\/[\w./@%-]+\.(?:woff2|woff|ttf|otf)$/iu.test(text)
      : /^[\p{L}\d\s,"'_-]+$/u.test(text),
  rule: 'Write the path of a font file in public/, as in "/fonts/inter.woff2", or names as in CSS, such as "Georgia, serif".',
};
const kinds = { accent: colour, background: colour, text: colour, font, headingFont: font };

/** These values go into the styles of Pakshi's pages as they are. */
export const checkLook = ({ pages: { look = {} } }: Pick<SiteDefinition, "pages">) =>
  Object.entries(kinds).flatMap(([name, { fits, rule }]) => {
    // SAFETY: `kinds` has the names of `look`.
    const value = look[name as keyof typeof kinds];
    return value === undefined || fits(value) ? [] : [`pages.look.${name} is "${value}". ${rule}`];
  });
