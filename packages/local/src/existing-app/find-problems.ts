import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { namesBeside } from "@repo/definition/hosting";
import { type Alias, type ESTree, parseSync, Visitor } from "vite";

import { readOwnSite } from "../own-site.ts";
import { appWrapper, generatedFile, readRegistration } from "../register.ts";
import { exportsThatUse, valuesOf } from "../statements.ts";
import { appSettings } from "../with-wrangler.ts";
import { checkBuild } from "./check-build.ts";
import { appResolver, handlersOfApp, sayLeftOut } from "./find-files.ts";
import { isAppWrapper, ownWorker } from "./join-app.ts";
import type { AppWorker } from "./read-app.ts";

/** Something that the app's owner has to change in a file of theirs. */
export interface Problem {
  /** The file, or `null` for a command. */
  readonly file: string | null;
  readonly says: string;
  /** What to write there, ready to paste. */
  readonly change: string | null;
}

const readText = (root: string, file: string) =>
  readFile(join(root, file), "utf8").catch(() => null);

/** The version of a package that the app has installed. */
async function versionOf(root: string, name: string) {
  const text = await readText(root, `node_modules/${name}/package.json`);
  if (text === null) return null;
  const { version }: { readonly version: string } = JSON.parse(text);
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return { version, major, minor };
}

async function* problemsWithVersions(root: string): AsyncGenerator<Problem> {
  const [vite, plugin] = await Promise.all([
    versionOf(root, "vite"),
    versionOf(root, "@cloudflare/vite-plugin"),
  ]);
  if (vite && vite.major < 8)
    yield {
      file: null,
      says: `Pakshi needs Vite 8, and the app has ${vite.version}. Update it before anything else.`,
      change: "npm install -D vite@8",
    };
  if (plugin && plugin.major === 1 && plugin.minor < 67)
    yield {
      file: null,
      says: `In development, @cloudflare/vite-plugin finds Pakshi from version 1.67 on, and the app has ${plugin.version}.`,
      change: "npm install -D @cloudflare/vite-plugin@^1.67",
    };
}

const bindingFor = ({ format, name }: AppWorker) => {
  const { runtime } = namesBeside(name);
  return {
    cf: `import { bindings } from "cf/config";\n\n// in env\nPAKSHI: bindings.worker({ worker: "${runtime}", props: { door: "site" } }),`,
    json: `// one more in "services"\n"services": [{ "binding": "PAKSHI", "service": "${runtime}", "props": { "door": "site" } }]`,
    toml: `[[services]]\nbinding = "PAKSHI"\nservice = "${runtime}"\nprops = { door = "site" }`,
  }[format];
};
const workflowsFor = ({ format, name }: AppWorker) => {
  const { workflows } = namesBeside(name);
  return {
    cf: `import { bindings, exports } from "cf/config";\n\n// in env\nWORKFLOWS: bindings.workflow({ name: "${workflows}", worker: "${name}", exportName: "Workflows" }),\n// in exports\nWorkflows: exports.workflow({ name: "${workflows}" }),`,
    json: `// one more in "workflows"\n"workflows": [{ "binding": "WORKFLOWS", "name": "${workflows}", "class_name": "Workflows" }]`,
    toml: `[[workflows]]\nbinding = "WORKFLOWS"\nname = "${workflows}"\nclass_name = "Workflows"`,
  }[format];
};

function* problemsWithWorker(worker: AppWorker, hasWorkflows: boolean): Generator<Problem> {
  const { file, format, pakshi, name, flags } = worker;
  const { runtime } = namesBeside(name);
  if (!pakshi)
    yield { file, says: "The Worker needs a binding to Pakshi.", change: bindingFor(worker) };
  else if (pakshi.service !== runtime)
    yield {
      file,
      says: `The binding PAKSHI leads to ${pakshi.service}. For Pakshi it has to lead to ${runtime}. If the name PAKSHI is something else of yours, that needs another name.`,
      change: bindingFor(worker),
    };
  else if (pakshi.entrypoint !== undefined && pakshi.entrypoint !== "default")
    yield {
      file,
      says: "The binding PAKSHI must use the Runtime's default export. Remove the named entrypoint.",
      change: bindingFor(worker),
    };
  else if (!pakshi.isForSite)
    yield {
      file,
      says: 'Set PAKSHI.props.door to "site" so the Runtime recognizes the app.',
      change: bindingFor(worker),
    };
  if (
    flags.includes("no_temporal") ||
    (!flags.includes("temporal") && (worker.compatibilityDate ?? "") < "2026-12-01")
  )
    yield {
      file,
      says: "Pakshi needs Temporal. Remove no_temporal and use a compatibility date of 2026-12-01 or later, or enable temporal.",
      change: {
        cf: 'compatibilityDate: "2026-12-31",',
        json: '"compatibility_date": "2026-12-31"',
        toml: '# above the first [section]\ncompatibility_date = "2026-12-31"',
      }[format],
    };
  if (!flags.includes("nodejs_compat"))
    yield {
      file,
      says: "Pakshi needs the compatibility flag nodejs_compat.",
      change: {
        cf: 'compatibilityFlags: ["nodejs_compat"],',
        json: '"compatibility_flags": ["nodejs_compat"]',
        toml: '# above the first [section]\ncompatibility_flags = ["nodejs_compat"]',
      }[format],
    };
  if (hasWorkflows && !worker.hasWorkflows)
    yield {
      file,
      says: "The site has a workflow, and the Worker has nothing that runs it.",
      change: workflowsFor(worker),
    };
  if (worker.isPlaced)
    yield {
      file,
      says: "With placement, Cloudflare drops what says that a request comes from Pakshi, and jobs, events and the buttons in Studio stop. Take it out.",
      change: null,
    };
  if (worker.hidesPakshi)
    yield {
      file,
      says: "Cloudflare answers a visit to a page below /pakshi/ with the app's index.html, so nobody could sign in or pay there. Let the Worker answer first, and name every address that it answers today, such as /api/*. Without that, those would get index.html too.",
      change: {
        cf: '// in assets\nrunWorkerFirst: ["/pakshi/*", "/api/*"],',
        json: '// in "assets"\n"run_worker_first": ["/pakshi/*", "/api/*"]',
        toml: '# in [assets]\nrun_worker_first = ["/pakshi/*", "/api/*"]',
      }[format],
    };
}

const fromEntry = (entry: string) => {
  const path = relative(join(entry, ".."), "src/pakshi.gen").replaceAll("\\", "/");
  return path.startsWith(".") ? path : `./${path}`;
};

/** What to write in the place of the last lines of the app's Worker. */
function wrapped(
  exported: ESTree.ExportDefaultDeclaration | undefined,
  code: string,
  name: string,
) {
  if (exported) {
    const { start, end } = exported.declaration;
    return `export default ${name}(${code.slice(start, end)});`;
  }
  return `export default ${name}({\n  // the same handlers as now: fetch, scheduled, queue, ...\n});`;
}

async function* problemsWithEntry(
  root: string,
  { entry, file, format }: AppWorker,
  hasWorkflows: boolean,
  alias: readonly Alias[],
  joined: boolean,
): AsyncGenerator<Problem> {
  const code = entry === null ? null : await readText(root, entry);
  if (entry === null || code === null) {
    yield {
      file,
      says: "The app uses the Worker that its framework brings. It needs a file of its own, in which its handlers stand in withPakshi.",
      change: {
        cf: `entrypoint: "./${ownWorker}",`,
        json: `"main": "${ownWorker}"`,
        toml: `# above the first [section]\nmain = "${ownWorker}"`,
      }[format],
    };
    return;
  }
  const { program, module, errors } = parseSync(entry, code);
  const [error] = errors;
  if (error) {
    yield { file: entry, says: error.message, change: null };
    return;
  }
  const exported = program.body.find((statement) => statement.type === "ExportDefaultDeclaration");
  const importedWrapper = module.staticImports
    .flatMap(({ entries, moduleRequest }) =>
      entries
        .filter(({ importName, isType }) => !isType && importName.name === "withPakshi")
        .map(({ localName }) => ({ name: localName.value, from: moduleRequest.value })),
    )
    .at(0);
  const wrapper = importedWrapper?.name ?? "withPakshi";
  const specifier = wrapper === "withPakshi" ? wrapper : `withPakshi as ${wrapper}`;
  const imported = `import { ${specifier} } from "${fromEntry(entry)}";`;
  const fromGenerated =
    importedWrapper &&
    appResolver(alias).resolveFileSync(join(root, entry), importedWrapper.from).path ===
      join(root, generatedFile);
  const addImport = fromGenerated ? "" : `${imported}\n\n`;
  const calls = new Set<number>();
  new Visitor({
    CallExpression({ callee }) {
      if (callee.type === "Identifier" && callee.name === wrapper) calls.add(callee.start);
    },
  }).visit(program);
  if (exported?.declaration.type === "ClassDeclaration")
    yield {
      file: entry,
      says: "The Worker is a class, and Pakshi can only stand around an object with handlers. Export an object with the same fetch.",
      change: `${addImport}export default ${wrapper}({ fetch: (request, env, ctx) => ... });`,
    };
  else if (!calls.size)
    yield {
      file: entry,
      says: "Wrap the default export in withPakshi to keep your handlers.",
      change: addImport + wrapped(exported, code, wrapper),
    };
  else if (joined && !fromGenerated)
    yield {
      file: entry,
      says: "Import withPakshi from the generated app wrapper.",
      change: imported,
    };
  else if (!exportsThatUse(program, ({ start }) => calls.has(start)).includes("default"))
    yield { file: entry, says: "Export the wrapped Worker as the default export.", change: null };
  if (hasWorkflows && !valuesOf(program).includes("Workflows"))
    yield {
      file: entry,
      says: "The Worker has to export the class that runs the workflows of the site.",
      change: `export { Workflows } from "${fromEntry(entry)}";`,
    };
}

/** Everything that is still missing in an app, in the order in which to do it. */
export async function findProblems(root: string, worker: AppWorker) {
  const { handlers, leftOut } = await handlersOfApp(root);
  const codes = await Promise.all(handlers.map((file) => readText(root, `src/${file}`)));
  const hasWorkflows = codes.some((code) => /\.workflow\s*\(/u.test(code ?? ""));
  const ignored = (await readText(root, ".gitignore")) ?? "";
  const notLoaded = sayLeftOut(leftOut);
  const { name, ownTool, cloud, origin } = await readOwnSite(root);
  const { problems, alias, ...build } = await checkBuild(root, worker);
  if (name !== worker.name || ownTool !== true || cloud !== undefined || origin !== undefined)
    problems.push({
      file: "pakshi.json",
      says: "Use the app's Worker name with ownTool enabled. Remove cloud and origin if present.",
      change: `"name": "${worker.name}", "ownTool": true`,
    });
  const usesVite = build.mode === "vite" || build.mode === "astro";
  if (usesVite) problems.push(...(await Array.fromAsync(problemsWithVersions(root))));
  const { code, conflict } = await readRegistration(root);
  const joined = isAppWrapper(code);
  const stale =
    !conflict &&
    joined &&
    !usesVite &&
    !problems.length &&
    code !== (await appWrapper(root, await appSettings(root), handlers));
  if (conflict) problems.push({ file: generatedFile, says: conflict, change: null });
  else if (!joined || stale)
    problems.push({
      file: generatedFile,
      says: "The app wrapper is missing or out of date. Generate it after setting up the site.",
      change: "npx pakshi generate",
    });
  problems.push(...problemsWithWorker(worker, hasWorkflows));
  problems.push(
    ...(await Array.fromAsync(problemsWithEntry(root, worker, hasWorkflows, alias, joined))),
  );
  if (!/^\/?\.pakshi\/?$/mu.test(ignored))
    problems.push({
      file: ".gitignore",
      says: "Pakshi keeps the data of this computer there.",
      change: ".pakshi/",
    });
  if (notLoaded !== null) problems.push({ file: null, says: notLoaded, change: null });
  return { problems, ...build };
}
