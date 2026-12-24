export const requiredSource = ["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts"];
const projectFiles = new Set([
  ...requiredSource,
  ".gitignore",
  "README.md",
  "cloudflare.config.ts",
  "vite.config.ts",
  "tsconfig.json",
  "tsconfig.base.json",
  "pnpm-workspace.yaml",
]);

const privateName =
  /^(?:node_modules|secrets?|credentials|id_(?:rsa|dsa|ecdsa|ed25519))(?:\.|$)|\.local(?:\.|$)|\.(?:env|crt|pem|key|p8|p12|pfx|jks|kdbx|cer|der|sqlite3?|db|map)$/iu;

/**
 * Whether a new build leaves this file out. A stored build is never checked for it, so that a name
 * can join this list without making the builds of existing sites unreadable.
 */
export function looksPrivate(path: string) {
  return path.split("/").some((part) => privateName.test(part));
}

/**
 * Says why no build can hold a file with this path, if so. It also applies to stored builds, so it
 * may only become more permissive.
 */
export function pathProblem(path: string) {
  for (const part of path.split("/")) {
    if (part === ".well-known") continue;
    if (part.startsWith(".")) return "is hidden, so it may be private";
    if (!/^[\w$@()+[\]. -]+$/u.test(part) || /^ |[. ]$/u.test(part))
      return "has a name with a character other than a-z, 0-9, space and . _ - + @ $ ( ) [ ]";
  }
  return undefined;
}

export const safePath = (path: string) => !pathProblem(path);

export const sourceDirectories: ReadonlySet<string> = new Set([
  "src",
  "lib",
  "pakshi-packages",
  "public",
  "migrations",
  "tests",
  "scripts",
]);
export function sourcePath(path: string) {
  if (projectFiles.has(path)) return true;
  if (path.startsWith("pakshi-packages/"))
    return /^pakshi-packages\/pakshi(?:-[a-z0-9-]+)?-\d+\.\d+\.\d+(?:-[\w.-]+)?\.tgz$/u.test(path);
  return (
    path.includes("/") &&
    sourceDirectories.has(path.slice(0, path.indexOf("/"))) &&
    path !== "src/routeTree.gen.ts" &&
    safePath(path)
  );
}

export function modulePath(path: string) {
  return safePath(path) && !path.includes(" ") && /\.m?js$/u.test(path);
}
