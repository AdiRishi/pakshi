import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { isParameterDeclaration, type SourceFile } from "typescript/ast";
import {
  API,
  type Checker,
  formatDiagnostics,
  ModuleKind,
  ScriptTarget,
  type Signature,
  type Symbol,
  SymbolFlags,
  type Type,
  TypeFormatFlags,
} from "typescript/sync";

import manifest from "../package.json" with { type: "json" };

const example = resolve("scripts/reference-site.ts");
const contracts = resolve("scripts/reference-contracts.ts");

const code = (text: string) => (text.includes("`") ? `\`\` ${text} \`\`` : `\`${text}\``);
const nameOf = (symbol: Symbol) => symbol.name + (symbol.flags & SymbolFlags.Optional ? "?" : "");

function describe(checker: Checker, symbol: Symbol) {
  const text = symbol.getDocumentationComment(checker).split("\n\n")[0]?.replaceAll("\n", " ");
  return text ? " " + text : "";
}

function members(type: Type) {
  return type.getProperties().filter((symbol) => !symbol.name.startsWith("__@"));
}

function typeText(checker: Checker, type: Type) {
  return checker.typeToString(type, undefined, TypeFormatFlags.NoTruncation);
}

function namedChoices(type: Type) {
  if (!type.isUnionType()) return;
  const choices = type.getTypes();
  if (choices.every((part) => part.isStringLiteralType())) return choices;
}

function detail(checker: Checker, type: Type, context?: SourceFile) {
  const choices = namedChoices(type);
  if (choices) return choices.map((value) => typeText(checker, value)).join(" | ");

  const text = checker.typeToString(type, context);
  // Omit truncated types, diagnostic messages and unbound type parameters from the call outline.
  if (/\.\.\.(?!\w)|Problem<|\[about\]|\$\d| extends |import\(|\b(never|any|[A-Z])\b/u.test(text))
    return "";
  return text;
}

function signature(checker: Checker, name: string, call: Signature, context?: SourceFile) {
  const args = call.getParameters().flatMap((parameter) => {
    const node = parameter.valueDeclaration?.resolve();
    const declaration = node && isParameterDeclaration(node) ? node : undefined;
    const rest = declaration?.dotDotDotToken;
    const optional = declaration?.questionToken;
    const value = checker.getTypeOfSymbol(parameter);
    if (rest && value.isTupleType() && !checker.getTypeArguments(value).length) return [];
    const type = optional ? checker.getNonNullableType(value) : value;
    const label = parameter.name.replace(/^__\d+$/u, "options");
    let input = detail(checker, type, context);
    if (!input && parameter.name === "options") {
      const fields = members(type).filter((field) => {
        const value = checker.getNonMissingTypeOfSymbol(field);
        const parts = value.isIntersectionType() ? value.getTypes() : [value];
        return !parts.some((part) => part.getAliasSymbol()?.name === "Problem");
      });
      if (fields.length) input = "{ " + fields.map(nameOf).join(", ") + " }";
    }
    return [(rest ? "..." : "") + label + (optional ? "?" : "") + (input ? ": " + input : "")];
  });
  const result = detail(checker, call.getReturnType(), context);
  return code(name + "(" + args.join(", ") + ")" + (result ? ": " + result : ""));
}

function methods(checker: Checker, type: Type, path: string): string[] {
  const lines: string[] = [];
  const children: string[] = [];
  for (const symbol of members(type)) {
    const value = checker.getTypeOfSymbol(symbol);
    const name = path + "." + symbol.name;
    const calls = value.getCallSignatures();
    if (path === "site" && symbol.name === "system") continue;
    if (calls.length) {
      for (const call of calls) {
        if (call.getReturnType().getProperty("unavailable")) continue;
        lines.push("- " + signature(checker, name, call) + describe(checker, symbol));
      }
    } else if (value.isObjectType()) {
      children.push(...methods(checker, value, name));
    }
  }
  return [...(lines.length ? ["## " + code(path), lines.join("\n")] : []), ...children];
}

function resultField(checker: Checker, type: Type) {
  if (type.getCallSignatures().length || namedChoices(type)) return detail(checker, type);
  if (type.isTypeParameter())
    return typeText(checker, checker.getDefaultFromTypeParameter(type) ?? type);
  if (!type.isUnionType() || !type.getTypes().some((part) => part.isTypeParameter()))
    return typeText(checker, type);
  return type
    .getTypes()
    .map((part) => {
      const value = part.isTypeParameter() ? checker.getDefaultFromTypeParameter(part) : part;
      return checker.typeToString(
        value ?? part,
        undefined,
        TypeFormatFlags.InTypeAlias | TypeFormatFlags.NoTruncation,
      );
    })
    .join(" | ");
}

function fields(checker: Checker, name: string, type: Type, kind: "options" | "result") {
  const lines = members(type).map((member) => {
    const value = checker.getNonMissingTypeOfSymbol(member);
    const text =
      kind === "options"
        ? detail(checker, checker.getBaseConstraintOfType(value) ?? value)
        : resultField(checker, value);
    return (
      "- " +
      code(nameOf(member) + (text ? ": " + text : "")) +
      (kind === "options" ? describe(checker, member) : "")
    );
  });
  return "## " + code(name) + "\n\n" + lines.join("\n");
}

function events(checker: Checker, site: Type) {
  const on = checker.getTypeOfPropertyOfType(site, "on")?.getCallSignatures()[0];
  if (!on) throw new Error("Missing site.on");
  const handler = checker.getParameterType(on, 1);
  // The named handler receives Events[E] & { eventId: string }.
  for (const choice of handler.isUnionType() ? handler.getTypes() : [handler]) {
    const run = checker.getTypeOfPropertyOfType(choice, "run")?.getCallSignatures()[0];
    if (!run) continue;
    const event = checker.getParameterType(run, 0);
    if (!event.isIntersectionType()) continue;
    const indexed = event.getTypes().find((part) => part.isIndexedAccessType());
    if (indexed)
      return members(indexed.getObjectType()).map((symbol) => {
        const fields = members(checker.getTypeOfSymbol(symbol)).map(nameOf);
        return "- " + code(symbol.name) + " " + code(fields.join(", ")) + describe(checker, symbol);
      });
  }
  throw new Error("Cannot read event payloads from site.on");
}

function sdk() {
  const paths = Object.entries(manifest.exports).map(([path, file]) => ({
    name: manifest.name + path.slice(1),
    file: resolve(file.replace(/\.js$/u, ".d.ts")),
  }));
  using api = new API();
  using snapshot = api.createSnapshot({
    createPrograms: [
      {
        rootFiles: [example, contracts, ...paths.map(({ file }) => file)],
        compilerOptions: {
          target: ScriptTarget.ESNext,
          module: ModuleKind.Preserve,
          types: [],
          strict: true,
          exactOptionalPropertyTypes: true,
          skipLibCheck: true,
        },
      },
    ],
  });
  const project = snapshot.getProjects()[0];
  if (!project) throw new Error("Cannot load the SDK declarations");
  const { checker, program } = project;
  const errors = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
  if (errors.length) throw new Error(formatDiagnostics(errors, program));

  function exportsOf(file: string) {
    const module = checker.getSymbolOfSourceFile(file);
    if (!module) throw new Error("Missing declarations for " + file);
    return checker.getExportsOfModule(module);
  }

  function exported(file: string, name: string) {
    const symbol = exportsOf(file).find((entry) => entry.name === name);
    if (!symbol) throw new Error("Missing export " + name);
    return symbol;
  }

  const context = program.getSourceFile(contracts);
  const imports: string[] = [];
  const definitions: string[] = [];
  const values: string[] = [];
  for (const path of paths) {
    const lines: string[] = [];
    const types: string[] = [];
    for (const entry of exportsOf(path.file)) {
      const symbol = entry.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(entry) : entry;
      if (symbol.flags & SymbolFlags.Value) {
        const value = checker.getTypeOfSymbol(symbol);
        const calls = value.getCallSignatures();
        const signatures = calls.map((call) => signature(checker, entry.name, call, context));
        lines.push("- " + (signatures.join(", ") || code(entry.name)) + describe(checker, symbol));
        if (path.name === manifest.name && calls[0]?.getReturnType().getProperty("made"))
          definitions.push(
            fields(checker, entry.name, checker.getParameterType(calls[0], 0), "options"),
          );
        if (path.name === manifest.name) definitions.push(...methods(checker, value, entry.name));
      } else {
        types.push(code(entry.name));
        if (path.name !== manifest.name) continue;
        const type = checker.getDeclaredTypeOfSymbol(symbol);
        if (entry.name === "SiteDefinition")
          definitions.unshift(fields(checker, "defineSite", type, "options"));
        else if (namedChoices(type))
          values.push("## " + code(entry.name), code(detail(checker, type)));
        else if (
          entry.name !== "Site" &&
          (type.isObjectType() || type.isIntersectionType()) &&
          members(type).length
        )
          values.push(fields(checker, entry.name, type, "result"));
      }
    }
    imports.push("## " + code(path.name), lines.join("\n"));
    if (types.length) imports.push("Exported types include " + types.join(", ") + ".");
  }
  const site = checker.getTypeOfSymbol(exported(example, "site"));
  const system = checker.getTypeOfPropertyOfType(site, "system");
  if (!system) throw new Error("Missing site.system");
  const contract = (name: string) => checker.getDeclaredTypeOfSymbol(exported(contracts, name));
  const permission = namedChoices(contract("Permission"));
  if (!permission) throw new Error("Expected named staff permissions");
  function staffCalls(method: string, name: string) {
    return members(contract(name))
      .map(
        (symbol) =>
          "- " +
          code(`staff.${method}("${symbol.name}", input)`) +
          " " +
          code(typeText(checker, checker.getTypeOfSymbol(symbol))),
      )
      .join("\n");
  }

  return {
    imports,
    definitions,
    values,
    system: methods(checker, system, "site.system"),
    testing: methods(checker, contract("Local"), "local"),
    methods: methods(checker, site, "site"),
    events: [events(checker, site).join("\n")],
    permissions: [permission.map((type) => "- " + code(type.value)).join("\n")],
    staff: [
      ...methods(checker, contract("StaffClient"), "staff"),
      "## Sign in",
      staffCalls("signIn", "SignIn"),
      "## Requests",
      staffCalls("call", "Calls"),
    ],
  };
}

function commands(path: string[] = []): string[] {
  const help = execFileSync(
    process.execPath,
    ["node_modules/@pakshi/cli/dist/index.js", ...path, "--help"],
    { encoding: "utf8", env: { NO_COLOR: "1" } },
  );
  const [usage, names] = help.split("\nSUBCOMMANDS\n");
  if (!usage?.includes("USAGE")) throw new Error("Cannot read pakshi --help");
  const body = path.length ? usage.replace(/\nGLOBAL FLAGS\n[\s\S]*$/u, "") : usage;
  if (!path.length && !names) throw new Error("Missing commands in pakshi --help");
  const sections = [
    "## " + code(["pakshi", ...path].join(" ")),
    "```text\n" + body.trim().replaceAll(/  +/gu, "  ") + "\n```",
  ];
  if (names) {
    for (const line of names.trimEnd().split("\n")) {
      const name = /^  ([\w-]+) /u.exec(line)?.[1];
      if (!name) throw new Error("Cannot read subcommand " + line);
      sections.push(...commands([...path, name]));
    }
  }
  return sections;
}

export async function writeReference(output: string) {
  const folder = join(output, "reference");
  await mkdir(folder, { recursive: true });
  const pages = { ...sdk(), cli: commands() };
  const index: string[] = [];
  async function page(file: keyof typeof pages, title: string, summary: string, guide: string) {
    index.push(`- [${title}](./reference/${file}.md). ${summary}`);
    const parts = ["# " + title, "[Reference](../reference.md)", guide, ...pages[file]];
    await writeFile(join(folder, file + ".md"), parts.filter(Boolean).join("\n\n") + "\n");
  }
  await page(
    "imports",
    "Imports",
    "Find an export or type by package entry point.",
    "See [definitions and fields](./definitions.md), [pages](../pages.md), [modules](../modules.md), [existing apps](../existing-app.md) and [tests](../testing.md).",
  );
  await page(
    "definitions",
    "Site and collection options",
    "Check fields, record ownership, staff visibility and account deletion.",
    "See [records](../records.md), [forms](../forms.md) and [content](../content.md). The [school example](./permissions.md) hides journals from staff.",
  );
  await page(
    "methods",
    "Site methods",
    "Find visitor calls for records, payments, the cart and checkout.",
    "The [example site](./permissions.md) sets the collection names and language. For business calls see [site.system](./system.md). For a shop, start with [the cart action](../cart.md). See [checkout](../checkout.md) for custom pages and [values](./values.md) for the fields of `CheckoutChoice`, `CheckoutTyped` and `OpenedCheckout`.",
  );
  await page(
    "system",
    "Business methods",
    "Use `site.system` for orders, stock, invoices and customer records.",
    "These calls act for the business. Only return data the visitor may see. See the [example site](./permissions.md), [orders](../orders.md) and [payments](../payments.md). If your app signs visitors in, see [app accounts](../app-users.md) for the different account methods.",
  );
  await page(
    "values",
    "SDK values",
    "Check the fields on carts, orders, payments and other exported types.",
    "See [imports](./imports.md) for all exported names and [checkout](../checkout.md) for a buyer's order.",
  );
  await page(
    "testing",
    "Test methods",
    "Look up the local clock, visitors and payments.",
    "See [test a site](../testing.md). Here `local` is the result of `await startTestSite(site)` for the [example site](./permissions.md).",
  );
  await page(
    "permissions",
    "Staff permissions",
    "Check role grants and access to private records.",
    'See [roles](../roles.md). Only an owner has `staff.edit`. The school keeps journals out of Studio\'s lists with `staff: "hidden"`. Staff with `people.export` can [still download them](../records.md#check-who-can-still-read-the-journal). With `owned: true`, students can read and change only their own records through `site.data.journals`.\n\n```ts\n' +
      (await readFile(example, "utf8")) +
      "```",
  );
  await page(
    "events",
    "Events",
    "Find the event name and payload fields for `site.on`.",
    "See [events and jobs](../events-and-jobs.md). These are the events on the [example site](./permissions.md). Every handler also receives `eventId`.",
  );
  await page(
    "staff",
    "Staff client",
    "Look up sign-in, module actions and staff request inputs.",
    "See [the staff app](../studio.md). Create `staff` with `createStaffClient()` from `pakshi/staff`.",
  );
  await page(
    "cli",
    "CLI commands",
    "Check usage, arguments and flags.",
    "See [deployment](../deploy.md), [hosting](../host.md) and [backups](../backups.md). Run `npx pakshi deploy --help` to check the installed CLI before deployment.",
  );
  const heading =
    "# Pakshi reference\n\nFor working examples, [find the job](./what-to-use.md). Each call shows its parameters and short types. A `?` marks an optional input. Your editor shows the full types for your site.";
  await writeFile(join(output, "reference.md"), heading + "\n\n" + index.join("\n") + "\n");
}
