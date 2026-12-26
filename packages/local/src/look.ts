import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import type { SiteLook } from "@repo/definition";
import { transform } from "lightningcss";
import { type AtRule, type Container, type Document, parse, type Rule } from "postcss";

/** Browsers that know only the colours that a mail program knows too. */
const longAgo = { safari: 9 << 16 };

const colours = [
  "background",
  "foreground",
  "muted",
  "muted-foreground",
  "primary",
  "primary-foreground",
  "border",
] as const;

type Variables = ReadonlyMap<string, string>;

const isRule = (node: Container | Document): node is Rule => node.type === "rule";
const isAtRule = (node: Container | Document): node is AtRule => node.type === "atrule";

/** Whether it holds for the whole page, and not only in the dark or on a phone. */
function isForAll(node: Container | Document | undefined): boolean {
  if (!node || node.type === "root") return true;
  return isAtRule(node) && node.name === "layer" && isForAll(node.parent);
}

/** What `:root` and Tailwind's `@theme` give a name. */
function variablesIn(css: string): Variables {
  const found = new Map<string, string>();
  parse(css).walkDecls(/^--/u, ({ prop, value, parent }) => {
    if (!parent) return;
    const isRoot = isRule(parent) && parent.selectors.includes(":root");
    const isTheme = isAtRule(parent) && parent.name === "theme";
    if ((isRoot || isTheme) && isForAll(parent.parent)) found.set(prop, value);
  });
  return found;
}

/** Puts in what a value refers to. `undefined` if that isn't in the stylesheet. */
function resolve(value: string, variables: Variables, depth = 0): string | undefined {
  let isWhole = depth < 10;
  const text = value.replaceAll(/var\(\s*(--[\w-]+)\s*\)/gu, (_, name: string) => {
    const next = variables.get(name);
    const inside = next && isWhole ? resolve(next, variables, depth + 1) : undefined;
    isWhole &&= inside !== undefined;
    return inside ?? "";
  });
  return isWhole && !text.includes("var(") ? text : undefined;
}

/** A colour as in "#1d4ed8". One that lets another shine through isn't a colour by itself. */
function hexOf(value: string): string | undefined {
  try {
    const { code } = transform({
      filename: "look.css",
      code: Buffer.from(`a{color:${value}}`),
      targets: longAgo,
      visitor: {
        Color: (colour) =>
          colour instanceof Object && colour.type === "light-dark" ? colour.light : undefined,
      },
    });
    let hex: string | undefined;
    transform({
      filename: "look.css",
      code,
      visitor: {
        Color(colour) {
          // The first one is for the oldest browsers.
          if (
            hex === undefined &&
            colour instanceof Object &&
            colour.type === "rgb" &&
            colour.alpha === 1
          )
            hex = `#${[colour.r, colour.g, colour.b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
          return undefined;
        },
      },
    });
    return hex;
  } catch {
    return undefined;
  }
}

const camel = (name: string) =>
  name.replaceAll(/-(\w)/gu, (_, letter: string) => letter.toUpperCase());

/** Mail programs know pixels only. */
function pixels(length: string | undefined) {
  const [, number, unit] = /^([\d.]+)(px|rem|em)?$/u.exec(length?.trim() ?? "") ?? [];
  return number && `${Math.round(Number(number) * (unit?.endsWith("em") ? 16 : 1))}px`;
}

/** What a stylesheet says about colours, letters and corners, in the names of shadcn/ui. */
export function lookIn(css: string): SiteLook {
  const variables = variablesIn(css);
  const read = (...names: readonly string[]) => {
    for (const name of names) {
      const value = variables.get(name);
      const text = value && resolve(value, variables);
      if (text) return text;
    }
    return undefined;
  };
  const look = [
    ...colours.map((name) => {
      const value = read(`--${name}`, `--color-${name}`);
      // Older ones of shadcn/ui have only the numbers of `hsl`.
      return [camel(name), value && (hexOf(value) ?? hexOf(`hsl(${value})`))] as const;
    }),
    ["radius", pixels(read("--radius"))] as const,
    ["font", read("--font-sans", "--font-body")] as const,
    ["headingFont", read("--font-heading", "--font-display")] as const,
  ];
  return Object.fromEntries(look.filter(([, value]) => value));
}

/** The look of a site from the stylesheets in its `src`, and which files those are. */
export async function readLook(root: string) {
  const files = await Array.fromAsync(glob("src/**/*.css", { cwd: root }));
  const paths = files.toSorted().map((file) => join(root, file));
  const sheets = await Promise.all(paths.map((path) => readFile(path, "utf8")));
  try {
    return { look: lookIn(sheets.join("\n")), paths };
  } catch {
    // Vite says what is wrong with the stylesheet, and where.
    return { look: {}, paths };
  }
}
