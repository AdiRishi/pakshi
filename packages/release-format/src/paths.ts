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
  /^(?:node_modules|uploads|secrets?|credentials|id_rsa|id_ed25519)(?:\.|$)|\.local(?:\.|$)|\.(?:crt|pem|key|p12|pfx|cer|der|sqlite|db|map)$/iu;

function safePath(path: string) {
  return path
    .split("/")
    .every(
      (part) =>
        /^[\w$@()+[\]-][\w$@()+[\]. -]*$/u.test(part) &&
        !/[. ]$/u.test(part) &&
        !privateName.test(part),
    );
}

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

export function assetPath(path: string) {
  return (
    safePath(path) &&
    /\.(?:m?js|css|woff2?|ttf|otf|svg|png|jpe?g|gif|webp|avif|ico|webmanifest|txt|xml|html)$/iu.test(
      path,
    )
  );
}

export function modulePath(path: string) {
  return safePath(path) && !path.includes(" ") && /\.m?js$/u.test(path);
}
