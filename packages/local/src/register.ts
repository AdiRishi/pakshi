import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const code = `// Pakshi writes this file, so that \`action\` and \`<Form>\` know your site. Don't edit it.
import type { site } from "./site";

declare module "pakshi" {
  interface Register {
    site: typeof site;
  }
}
`;

/** Tells the types of `pakshi` which site this is. */
export function registerSite(root: string) {
  if (!existsSync(join(root, "src/site.ts"))) return;
  const file = join(root, "src/pakshi.gen.ts");
  if (!existsSync(file) || readFileSync(file, "utf8") !== code) writeFileSync(file, code);
}
