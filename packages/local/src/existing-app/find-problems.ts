import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { namesBeside } from "@repo/definition/hosting";
import { parseSync } from "vite";

import { readOwnSite } from "../own-site.ts";
import { generatedFile } from "../register.ts";
import { handlersOfApp, sayLeftOut } from "./find-files.ts";
import type { AppWorker } from "./read-app.ts";

/** Something that the app's owner has to change in a file of theirs. */
export interface Problem {
  /** The file, or `null` for a command. */
  readonly file: string | null;
  readonly says: string;
  /** What to write there, ready to paste. */
  readonly change: string | null;
}

const viteFiles = ["ts", "mts", "js", "mjs"].map((end) => `vite.config.${end}`);
const astroFiles = ["mjs", "ts", "js", "mts"].map((end) => `astro.config.${end}`);
const present = (root: string, files: readonly string[]) =>
  files.find((file) => existsSync(join(root, file)));

/** The file in which the app names its Vite plugins. An app without one is built by Wrangler. */
const buildFileOf = (root: string) => present(root, astroFiles) ?? present(root, viteFiles);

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
  else if (!pakshi.isForSite)
    yield {
      file,
      says: "The binding PAKSHI lacks its props, so Pakshi wouldn't know that the app asks.",
      change: bindingFor(worker),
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

/** Where `pakshi add` writes a Worker for an app that has only the one of its framework. */
export const ownWorker = "src/worker.ts";

const fromEntry = (entry: string) => {
  const path = relative(join(entry, ".."), "src/pakshi.gen").replaceAll("\\", "/");
  return path.startsWith(".") ? path : `./${path}`;
};

/** What to write in the place of the last lines of the app's Worker. */
function wrapped(entry: string, code: string) {
  const { program } = parseSync(entry, code);
  const exported = program.body.find((statement) => statement.type === "ExportDefaultDeclaration");
  if (exported) {
    const { start, end } = exported.declaration;
    return `export default withPakshi(${code.slice(start, end)});`;
  }
  return "export default withPakshi({\n  // the same handlers as now: fetch, scheduled, queue, ...\n});";
}

async function* problemsWithEntry(
  root: string,
  { entry, file, format }: AppWorker,
  hasWorkflows: boolean,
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
  const imported = `import { withPakshi } from "${fromEntry(entry)}";`;
  if (/^export default (?:abstract )?class\b/mu.test(code))
    yield {
      file: entry,
      says: "The Worker is a class, and Pakshi can only stand around an object with handlers. Export an object with the same fetch.",
      change: `${imported}\n\nexport default withPakshi({ fetch: (request, env, ctx) => ... });`,
    };
  else if (!/\bwithPakshi\s*\(/u.test(code))
    yield {
      file: entry,
      says: "Put your handlers into withPakshi. They stay as they are.",
      change: `${imported}\n\n${wrapped(entry, code)}`,
    };
  if (hasWorkflows && !/\bWorkflows\b/u.test(code))
    yield {
      file: entry,
      says: "The Worker has to export the class that runs the workflows of the site.",
      change: `export { Workflows } from "${fromEntry(entry)}";`,
    };
}

async function* problemsWithBuild(
  root: string,
  worker: AppWorker,
  file: string | undefined,
): AsyncGenerator<Problem> {
  if (file === undefined) {
    if (!worker.buildCommand?.includes("pakshi generate"))
      yield {
        file: worker.file,
        says: "Without this, a new file in src/handlers could be missing online.",
        change:
          worker.format === "toml"
            ? '[build]\ncommand = "npx pakshi generate"'
            : `"build": { "command": "${worker.buildCommand ? `${worker.buildCommand} && ` : ""}npx pakshi generate" }`,
      };
    return;
  }
  if (/\bpakshi\s*\(/u.test((await readText(root, file)) ?? "")) return;
  const imported = 'import { pakshi } from "pakshi/vite";';
  yield {
    file,
    says: "Vite needs the plugin of Pakshi, before the others. It only adds something.",
    change: file.startsWith("astro")
      ? `${imported}\n\n// in defineConfig\nvite: { plugins: [pakshi()] },`
      : `${imported}\n\n// first in plugins\nplugins: [pakshi(), ...],`,
  };
}

/** Everything that is still missing in an app, in the order in which to do it. */
export async function findProblems(root: string, worker: AppWorker) {
  const buildFile = buildFileOf(root);
  const { handlers, leftOut } = await handlersOfApp(root);
  const codes = await Promise.all(handlers.map((file) => readText(root, `src/${file}`)));
  const hasWorkflows = codes.some((code) => /\.workflow\s*\(/u.test(code ?? ""));
  const ignored = (await readText(root, ".gitignore")) ?? "";
  const notLoaded = sayLeftOut(leftOut);
  const { name } = await readOwnSite(root);
  const problems: Problem[] = [
    ...(name === worker.name
      ? []
      : [
          {
            file: "pakshi.json",
            says: "Pakshi has to know what the Worker of the app is called.",
            change: `"name": "${worker.name}"`,
          },
        ]),
    ...(await Array.fromAsync(problemsWithVersions(root))),
    ...(existsSync(join(root, generatedFile)) || buildFile !== undefined
      ? []
      : [
          {
            file: null,
            says: `${generatedFile} isn't there yet.`,
            change: "npx pakshi generate",
          },
        ]),
    ...(await Array.fromAsync(problemsWithBuild(root, worker, buildFile))),
    ...problemsWithWorker(worker, hasWorkflows),
    ...(await Array.fromAsync(problemsWithEntry(root, worker, hasWorkflows))),
    ...(/^\/?\.pakshi\/?$/mu.test(ignored)
      ? []
      : [
          {
            file: ".gitignore",
            says: "Pakshi keeps the data of this computer there.",
            change: ".pakshi/",
          },
        ]),
    ...(notLoaded === null ? [] : [{ file: null, says: notLoaded, change: null }]),
  ];
  const howToStart =
    buildFile === undefined
      ? "`npx pakshi dev` starts the app and Studio together."
      : "Start the app as usual. The terminal shows Studio's address.";
  return { problems, howToStart };
}
