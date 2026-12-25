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

/** Longer types than this help nobody. The comment says what goes in. */
const longestType = 70;
/** Type parameters such as `P`, and types that are worked out from the definition. */
const machinery = /\n|\b[A-Z]\b|<|\b(?:extends|infer|keyof)\b/u;

function readFile(path: string) {
  const source = readFileSync(join(import.meta.dirname, "..", path), "utf8");
  const { program, comments } = parseSync(path, source);
  const textOf = ({ start, end }: ESTree.Span) => source.slice(start, end);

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

  /** The object types that a type is made of, also where it depends on something. */
  function objectsIn(type: Type | null | undefined): readonly ESTree.TSTypeLiteral[] {
    switch (type?.type) {
      case "TSTypeLiteral":
        return [type];
      case "TSIntersectionType":
      case "TSUnionType":
        return type.types.flatMap(objectsIn);
      case "TSConditionalType":
        return [type.trueType, type.falseType].flatMap(objectsIn);
      case "TSParenthesizedType":
      case "TSTypeOperator":
        return objectsIn(type.typeAnnotation);
      case "TSArrayType":
        return objectsIn(type.elementType);
      case "TSTypeReference":
        return type.typeArguments?.params.flatMap(objectsIn) ?? [];
      default:
        return [];
    }
  }

  const entriesIn = (type: Type | null | undefined) =>
    unique(objectsIn(type).flatMap(({ members }) => members.flatMap(readMember)));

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
    if (type && /^(?:never|undefined|Problem<[\s\S]*>|Unavailable<[\s\S]*>)$/u.test(textOf(type)))
      return [];
    const inside = entriesIn(type);
    const name = textOf(member.key).replaceAll('"', "") + (member.optional ? "?" : "");
    const written = type && !inside.length ? textOf(type).replaceAll(/\breadonly /gu, "") : "";
    const isReadable = written.length <= longestType && !machinery.test(written);
    return [{ code: written && isReadable ? `${name}: ${written}` : name, comment, inside }];
  }

  return { program, commentBefore, entriesIn, readMember, typeOfParameter, textOf };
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
export function readDeclaration(path: string, name: string): Omit<Entry, "code"> {
  const { program, commentBefore, entriesIn, readMember, typeOfParameter, textOf } = readFile(path);
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    const comment = commentBefore(statement);
    switch (declaration?.type) {
      case "TSInterfaceDeclaration":
        if (declaration.id.name !== name) break;
        return { comment, inside: unique(declaration.body.body.flatMap(readMember)) };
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
