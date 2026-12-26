import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import type { SiteLook } from "@repo/definition";
import { isFontNames } from "@repo/definition/check";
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
    if (!(isRoot || isTheme) || !isForAll(parent.parent)) return;
    // Wherever it stands, a default gives way to what the site says, as with Tailwind.
    const isDefault = isTheme && /\bdefault\b/u.test(parent.params);
    if (!isDefault || !found.has(prop)) found.set(prop, value);
  });
  return found;
}

/** Where the bracket ends that is open at `from`. */
function endOfBracket(text: string, from: number) {
  let open = 1;
  for (let at = from; at < text.length; at += 1) {
    if (text[at] === "(") open += 1;
    if (text[at] === ")") open -= 1;
    if (open === 0) return at;
  }
  return -1;
}

/**
 * Puts in what a value refers to, or what it says for a name that isn't there. `undefined` if the
 * stylesheet has neither.
 */
function resolve(value: string, variables: Variables, depth = 0): string | undefined {
  const start = value.indexOf("var(");
  if (start === -1) return value;
  const end = endOfBracket(value, start + 4);
  // Two names can refer to each other.
  if (end === -1 || depth > 20) return undefined;
  const [name = "", ...rest] = value.slice(start + 4, end).split(",");
  const found = variables.get(name.trim()) ?? (rest.length ? rest.join(",").trim() : undefined);
  const inside = found && resolve(found, variables, depth + 1);
  return (
    inside && resolve(value.slice(0, start) + inside + value.slice(end + 1), variables, depth + 1)
  );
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

interface Read {
  readonly look: SiteLook;
  /** What couldn't be read, for whoever wrote the stylesheet. */
  readonly problems: readonly string[];
}

/** What a stylesheet says about colours, letters and corners, in the names of shadcn/ui. */
export function lookIn(css: string): Read {
  const variables = variablesIn(css);
  const problems: string[] = [];
  const read = (...names: readonly string[]) => {
    for (const name of names) {
      const value = variables.get(name);
      const text = value && resolve(value, variables);
      if (text) return { name, text };
    }
    return undefined;
  };
  const fontAt = (...names: readonly string[]) => {
    const found = read(...names);
    if (!found || isFontNames(found.text)) return found?.text;
    problems.push(
      `Emails leave out ${found.name}, because "${found.text}" isn't a list of names such as "Georgia, serif".`,
    );
    return undefined;
  };
  const look = [
    ...colours.map((name) => {
      const value = read(`--${name}`, `--color-${name}`)?.text;
      // Older ones of shadcn/ui have only the numbers of `hsl`.
      return [camel(name), value && (hexOf(value) ?? hexOf(`hsl(${value})`))] as const;
    }),
    ["radius", pixels(read("--radius")?.text)] as const,
    ["font", fontAt("--font-sans", "--font-body")] as const,
    ["headingFont", fontAt("--font-heading", "--font-display")] as const,
  ];
  return { look: Object.fromEntries(look.filter(([, value]) => value)), problems };
}

/** The look of a site from the stylesheets in its `src`, and which files those are. */
export async function readLook(
  root: string,
): Promise<Read & { readonly paths: readonly string[] }> {
  const files = await Array.fromAsync(glob("src/**/*.css", { cwd: root }));
  const paths = files.toSorted().map((file) => join(root, file));
  const sheets = await Promise.all(paths.map((path) => readFile(path, "utf8")));
  try {
    return { ...lookIn(sheets.join("\n")), paths };
  } catch {
    // Vite says what is wrong with the stylesheet, and where.
    return { look: {}, problems: [], paths };
  }
}
