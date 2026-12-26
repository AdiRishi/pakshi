import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseSync, type ESTree } from "vite";

/** One name in the SDK, and the names inside it. */
export interface Entry {
  /** Such as `limit?: number` or `get(idOrKey, options)`. */
  readonly code: string;
  readonly comment: string;
  readonly inside: readonly Entry[];
}

type Type = ESTree.TSType;
type Member = ESTree.TSSignature;
type Declared = ESTree.TSInterfaceDeclaration | ESTree.TSTypeAliasDeclaration;

/** Longer types than this help nobody. The comment says what goes in. */
const longestType = 70;
/** Type parameters such as `P`, and types that are worked out from the definition. */
const machinery = /\n|\b[A-Z]\b|<|\b(?:extends|infer|keyof)\b/u;
/**
 * What an interface may extend from another file, because it has nothing for a reader, or a heading
 * of its own.
 */
const withoutOptions = new Set(["Error", "OtherNames", "Reads"]);

/**
 * `headed` are the names of the file that have a heading of their own. What a type takes over from
 * one of them isn't repeated. What it takes over from any other type of the file is listed with it.
 */
function readFile(path: string, headed: ReadonlySet<string>) {
  const source = readFileSync(join(import.meta.dirname, "..", path), "utf8");
  const { program, comments } = parseSync(path, source);
  const textOf = ({ start, end }: ESTree.Span) => source.slice(start, end);
  const declared = new Map(
    program.body.flatMap((statement): [string, Declared][] => {
      const declaration =
        statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
      return declaration?.type === "TSInterfaceDeclaration" ||
        declaration?.type === "TSTypeAliasDeclaration"
        ? [[declaration.id.name, declaration]]
        : [];
    }),
  );

  /** The documentation comment right before something. */
  function commentBefore({ start }: ESTree.Span) {
    const comment = comments.findLast(({ end }) => end <= start);
    const between = comment && source.slice(comment.end, start).trim();
    // The `|` is between two members of a union.
    if (!comment?.value.startsWith("*") || (between !== "" && between !== "|")) return "";
    return comment.value
      .slice(1)
      .split("\n")
      .map((line) => line.replace(/^\s*\* ?/u, "").trimEnd())
      .join("\n")
      .trim();
  }

  /** The members of a type of this file that has no heading, and nothing for any other name. */
  function takenOver(name: string, seen: ReadonlySet<string>): readonly Member[] {
    const declaration = declared.get(name);
    if (!declaration || headed.has(name) || seen.has(name)) return [];
    const inside = new Set([...seen, name]);
    return declaration.type === "TSInterfaceDeclaration"
      ? membersOf(declaration, inside)
      : membersIn(declaration.typeAnnotation, inside);
  }

  /** What an interface has itself, after what it extends. A later member of the same name wins. */
  function membersOf(
    declaration: ESTree.TSInterfaceDeclaration,
    seen: ReadonlySet<string> = new Set([declaration.id.name]),
  ): readonly Member[] {
    const inherited = declaration.extends.flatMap(({ expression }) => {
      const name = textOf(expression);
      if (!declared.has(name) && !withoutOptions.has(name))
        throw new Error(
          `${path}: ${declaration.id.name} extends ${name}, which is in another file, so the reference would lose its options. Declare ${name} in this file, or add it to withoutOptions in scripts/read-types.ts if it has none.`,
        );
      return takenOver(name, seen);
    });
    return [...inherited, ...declaration.body.body];
  }

  /** The members of the object types that a type is made of, also where it depends on something. */
  function membersIn(type: Type | null | undefined, seen: ReadonlySet<string>): readonly Member[] {
    const inner = (one: Type | null | undefined) => membersIn(one, seen);
    switch (type?.type) {
      case "TSTypeLiteral":
        return type.members;
      case "TSIntersectionType":
      case "TSUnionType":
        return type.types.flatMap(inner);
      case "TSConditionalType":
        return [type.trueType, type.falseType].flatMap(inner);
      case "TSParenthesizedType":
      case "TSTypeOperator":
        return inner(type.typeAnnotation);
      case "TSArrayType":
        return inner(type.elementType);
      case "TSTypeReference":
        return [
          ...takenOver(textOf(type.typeName), seen),
          ...(type.typeArguments?.params.flatMap(inner) ?? []),
        ];
      default:
        return [];
    }
  }

  const entriesIn = (type: Type | null | undefined) =>
    unique(membersIn(type, new Set()).flatMap(readMember));

  const parameterName = (parameter: ESTree.ParamPattern) => {
    const pattern = parameter.type === "RestElement" ? parameter.argument : parameter;
    if (pattern.type !== "Identifier") return "options";
    return pattern.name + (pattern.optional ? "?" : "");
  };
  const typeOfParameter = (parameter: ESTree.ParamPattern | undefined) =>
    parameter && "typeAnnotation" in parameter ? parameter.typeAnnotation?.typeAnnotation : null;

  function readMember(member: Member): Entry[] {
    const comment = commentBefore(member);
    if (member.type === "TSMethodSignature") {
      const names = member.params.map(parameterName).join(", ");
      const inside = member.params.flatMap((parameter) => entriesIn(typeOfParameter(parameter)));
      return [{ code: `${textOf(member.key)}(${names})`, comment, inside }];
    }
    if (member.type !== "TSPropertySignature" || member.computed) return [];
    const type = member.typeAnnotation?.typeAnnotation;
    // The compiler shows these, and nobody writes them.
    if (type && /^(?:never|undefined|(?:Problem|Unavailable|Wrong)<[\s\S]*>)$/u.test(textOf(type)))
      return [];
    const inside = entriesIn(type);
    const name = textOf(member.key).replaceAll('"', "") + (member.optional ? "?" : "");
    const written = type && !inside.length ? textOf(type).replaceAll(/\breadonly /gu, "") : "";
    const isReadable = written.length <= longestType && !machinery.test(written);
    return [{ code: written && isReadable ? `${name}: ${written}` : name, comment, inside }];
  }

  return { program, commentBefore, entriesIn, membersOf, readMember, typeOfParameter, textOf };
}

/** Several branches of a type can have the same option. The one with a comment says more. */
function unique(entries: readonly Entry[]) {
  const byCode = new Map<string, Entry>();
  for (const entry of entries) {
    const name = entry.code.replace(/\?|:.*$/gu, "");
    if (!byCode.get(name)?.comment) byCode.set(name, entry);
  }
  return [...byCode.values()];
}

/** Reads one function, constant, interface or type with everything that is in it. */
export function readDeclaration(
  path: string,
  name: string,
  headed: ReadonlySet<string>,
): Omit<Entry, "code"> {
  const { program, commentBefore, entriesIn, membersOf, readMember, typeOfParameter, textOf } =
    readFile(path, headed);
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    const comment = commentBefore(statement);
    switch (declaration?.type) {
      case "TSInterfaceDeclaration":
        if (declaration.id.name !== name) break;
        return { comment, inside: unique(membersOf(declaration).flatMap(readMember)) };
      case "TSTypeAliasDeclaration": {
        if (declaration.id.name !== name) break;
        const { typeAnnotation: type } = declaration;
        const isListOfTexts =
          type.type === "TSUnionType" && type.types.every(({ type }) => type === "TSLiteralType");
        const inside = isListOfTexts
          ? type.types.map((one) => ({
              code: textOf(one),
              comment: commentBefore(one),
              inside: [],
            }))
          : entriesIn(type);
        return { comment, inside };
      }
      case "TSDeclareFunction":
      case "FunctionDeclaration":
        if (declaration.id?.name !== name) break;
        return { comment, inside: entriesIn(typeOfParameter(declaration.params[0])) };
      case "VariableDeclaration":
        if (!declaration.declarations.some(({ id }) => textOf(id).startsWith(name))) break;
        return { comment, inside: [] };
      default:
    }
  }
  throw new Error(`${path} has no ${name}. Change the list in scripts/reference.ts.`);
}
