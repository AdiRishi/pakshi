import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { SiteDefinition } from "@repo/definition";
import { fromPakshi, studioPagesModule } from "@repo/definition/hosting";
import { type Alias, build, type Plugin, runnerImport } from "vite";

import { siteFile } from "./site-files.ts";
import { pagesOfApp } from "./studio-menu.ts";
import { studioPages } from "./studio-pages.ts";

type Added = NonNullable<SiteDefinition["modules"]>;
type One = Added[string];

export interface AddedModulesBuild {
  /** The file that the Runtime loads beside itself. */
  readonly code: string;
  /** The files that it was made from. */
  readonly sources: readonly string[];
}

/** A module runs in the Runtime's Worker, and must not find the bindings of that. */
const withoutBindings: Plugin = {
  name: "pakshi:without-bindings",
  enforce: "pre",
  resolveId(id, importer) {
    if (id.startsWith("cloudflare:"))
      this.error(
        `${importer ?? "A module"} imports ${id}. A module gets what it may use from "@pakshi/module/runtime".`,
      );
    return id.startsWith("node:") ? { id, external: true } : null;
  },
};

/** The part of a package that works in the Runtime, from where the site finds the package. */
const runtimeOf = (root: string, { id, package: name }: One) => {
  try {
    return createRequire(join(root, "src/")).resolve(`${name}/runtime`);
  } catch (cause) {
    throw new Error(
      `Pakshi can't find "${name}/runtime", the part of the module ${id} that works beside the data. Install the package, and look for "./runtime" in its exports.`,
      { cause },
    );
  }
};

const entry = "virtual:pakshi/added-modules";
const connect = "virtual:pakshi/connect";

const readIds = (module: { readonly default: { readonly modules: readonly { id: string }[] } }) =>
  module.default.modules.map(({ id }) => id);

/**
 * Loads the file once, as the Runtime does. One that throws there would stop the whole Runtime, and
 * whoever deploys it would only hear that something went wrong.
 */
async function checkStart(code: string, added: readonly One[]) {
  // Each line of a stack trace names the file, so the code itself can't be the name.
  const folder = await mkdtemp(join(tmpdir(), "pakshi-modules-"));
  const file = join(folder, "added-modules.mjs");
  await writeFile(file, code);
  const ids = await import(/* @vite-ignore */ pathToFileURL(file).href)
    .then(readIds, (cause: unknown) => {
      const why = cause instanceof Error ? cause.message : String(cause);
      throw new Error(
        `The modules that src/site.ts adds can't start: ${added.map(({ id }) => id).join(", ")}. ${why}`,
        { cause },
      );
    })
    .finally(() => rm(folder, { recursive: true }));
  for (const { id, package: name } of added)
    if (!ids.includes(id))
      throw new Error(
        `src/site.ts adds the module ${id}, and "${name}/runtime" has ${ids.join(", ")}. Write the ID of the contract into siteModule.`,
      );
}

/**
 * Builds the modules that a site added into one file for its Runtime. They take their own version of
 * `@pakshi/module` and of Effect along. The site's own Worker has only what `src/site.ts` imports.
 */
export async function buildAddedModules(
  root: string,
  definition: SiteDefinition,
): Promise<AddedModulesBuild> {
  const { pages, sources } = await studioPages(root, definition);
  const added = definition.modules ?? {};
  const files = Object.values(added).map((one) => runtimeOf(root, one));
  const [first] = files;
  if (first === undefined) return { code: studioPagesModule(pages), sources };
  const studio = `studioPages:Object.fromEntries(${JSON.stringify(pages)})`;
  const names = files.map((_, index) => `module${index}`);
  const code = [
    `import { connect } from "${connect}";`,
    ...files.map((file, index) => `import ${names[index]} from ${JSON.stringify(file)};`),
    `export default { ...connect([${names.join(", ")}]), ${studio} };`,
  ].join("\n");
  const joining: Plugin = {
    name: "pakshi:added-modules",
    enforce: "pre",
    resolveId(id) {
      // From the first module, because a site may not have the package itself.
      return id === connect ? this.resolve("@pakshi/module/added", first) : null;
    },
  };
  const chunk = await bundleWorker(root, code, [joining, withoutBindings]);
  await checkStart(chunk.code, Object.values(added));
  return {
    code: chunk.code,
    sources: [...sources, ...chunk.moduleIds.filter((id) => !id.startsWith("\0"))],
  };
}

export async function bundleWorker(root: string, code: string, plugins: Plugin[]) {
  const main: Plugin = {
    name: "pakshi:worker-entry",
    enforce: "pre",
    resolveId: (id) => (id === entry ? `\0${entry}` : undefined),
    load: (id) => (id === `\0${entry}` ? code : undefined),
  };
  const built = await build({
    configFile: false,
    logLevel: "error",
    root,
    plugins: [main, ...plugins],
    resolve: { conditions: ["workerd", "worker", "module", "import", "default"] },
    ssr: { noExternal: true, target: "webworker" },
    build: {
      target: "esnext",
      write: false,
      minify: true,
      ssr: true,
      rolldownOptions: { input: { added: entry }, output: { codeSplitting: false } },
    },
  });
  const [output] = [built].flat();
  const chunk = output && "output" in output ? output.output[0] : undefined;
  if (chunk?.type !== "chunk") throw new Error("Vite built nothing from the modules of this site.");
  return chunk;
}

export const siteWorker = (studio: string) => `
import { createSiteWorker } from "pakshi/worker";
import { site } from "/${siteFile}";

const studio = ${studio};
const worker = createSiteWorker({ site, studio, handler: { fetch: () => new Response() } });
`;

const describe = "virtual:pakshi/describe";
/** Asks the site for its definition, here and not in a Worker. */
const describeCode = (studio: string) => `
${siteWorker(studio)}
const answer = await worker.fetch(new Request("https://site/pakshi/definition"), {}, ${JSON.stringify(fromPakshi)});
export default await answer.json();
`;

/**
 * The same for the site as it is now, before anything of it runs. The Runtime has to have its modules
 * when it starts.
 */
export async function modulesOfSite(root: string) {
  return buildAddedModules(root, await definitionOf(root));
}

/** What `src/site.ts` says, without its handlers and texts. */
export async function definitionOf(root: string, alias: readonly Alias[] = []) {
  const studio = JSON.stringify(Object.fromEntries(await pagesOfApp(root)));
  const { module } = await runnerImport<{ readonly default: SiteDefinition }>(describe, {
    root,
    resolve: { alias: [...alias] },
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "pakshi:describe",
        resolveId: (id) => (id === describe ? `\0${describe}` : undefined),
        load: (id) => (id === `\0${describe}` ? describeCode(studio) : undefined),
      },
    ],
  });
  return module.default;
}
