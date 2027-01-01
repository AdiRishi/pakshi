import type { Json } from "@repo/definition/wire";
import * as Predicate from "effect/Predicate";

/** A schema as JSON Schema has it, in the parts that Effect writes. */
export interface Shape {
  readonly $ref?: string;
  readonly type?: string;
  readonly enum?: readonly Json[];
  readonly const?: Json;
  readonly anyOf?: readonly Shape[];
  readonly oneOf?: readonly Shape[];
  readonly allOf?: readonly Shape[];
  readonly properties?: Shapes;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | Shape;
  /** What a name in a record can be, if not every one. */
  readonly propertyNames?: Shape;
  readonly items?: Shape | false;
  readonly prefixItems?: readonly Shape[];
  readonly not?: Shape;
  /** Limits, such as `maxLength`. */
  readonly [limit: string]: Json | Shape | Shapes | readonly Shape[] | undefined;
}
interface Shapes {
  readonly [name: string]: Shape;
}
/** A shape with those that it names. */
export interface Described {
  readonly shape: Shape;
  readonly names: Shapes;
}

export interface Sides {
  /** Such as "An older site". */
  readonly sender: string;
  /** Such as "today's Runtime". */
  readonly reader: string;
  /** Whether the reader refuses what it doesn't know. */
  readonly isStrict: boolean;
}

const looser = {
  minimum: (sent: number, read: number) => read <= sent,
  minLength: (sent: number, read: number) => read <= sent,
  minItems: (sent: number, read: number) => read <= sent,
  exclusiveMinimum: (sent: number, read: number) => read <= sent,
  maximum: (sent: number, read: number) => read >= sent,
  maxLength: (sent: number, read: number) => read >= sent,
  maxItems: (sent: number, read: number) => read >= sent,
  exclusiveMaximum: (sent: number, read: number) => read >= sent,
};
const isLimit = (name: string): name is keyof typeof looser => name in looser;
/** What a shape says beside its limits. Anything else is compared as it is. */
const structure = new Set([
  "$ref",
  "type",
  "enum",
  "const",
  "anyOf",
  "oneOf",
  "allOf",
  "properties",
  "required",
  "additionalProperties",
  "propertyNames",
  "items",
  "prefixItems",
  "not",
]);

/** Leads to a shape by its name, as in "#/$defs/Said". */
export const refTo = (name: string) =>
  `#/$defs/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`;
const nameIn = (ref: string) =>
  ref.replace("#/$defs/", "").replaceAll("~1", "/").replaceAll("~0", "~");

const list = (values: readonly string[]) => values.join(" or ");

/** A shape in a few words, such as `"asc" or "desc"`. */
function say(shape: Shape): string {
  if (shape.not) return "nothing";
  if (shape.const !== undefined) return JSON.stringify(shape.const);
  if (shape.enum) return list(shape.enum.map((value) => JSON.stringify(value)));
  const kinds = shape.anyOf ?? shape.oneOf;
  if (kinds) return list([...new Set(kinds.map(say))]);
  if (shape.$ref !== undefined) return nameIn(shape.$ref);
  return shape.type ?? "anything";
}

/**
 * What the reader can't read of all that the sender may send, in sentences. There are none if every
 * value of one shape is fine for the other.
 */
export function misread(sent: Described, read: Described, sides: Sides): readonly string[] {
  const { sender, reader, isStrict } = sides;
  const compared = new Set<string>();

  const open = (shape: Shape, { names }: Described): Shape => {
    if (shape.$ref === undefined) return shape;
    const named = names[nameIn(shape.$ref)];
    if (!named) throw new Error(`There is no shape ${shape.$ref}.`);
    return open(named, { shape: named, names });
  };
  /** Effect writes some of the limits as parts of their own. */
  const whole = (shape: Shape, of: Described): Shape => {
    const { allOf = [], ...own } = open(shape, of);
    return Object.assign({}, own, ...allOf.map((part) => whole(part, of)));
  };

  function compare(from: Shape, to: Shape, place: string): readonly string[] {
    if ((from.$ref ?? to.$ref) === undefined) return compareInside(from, to, place);
    // A shape can have itself inside, such as a list of blocks.
    const pair = JSON.stringify([from, to]);
    if (compared.has(pair)) return [];
    const { size } = compared;
    compared.add(pair);
    const problems = compareInside(from, to, place);
    // One kind of a union can fail where another fits, and the same pair can stand alone elsewhere.
    if (problems.length) for (const failed of [...compared].slice(size)) compared.delete(failed);
    return problems;
  }

  function compareInside(from: Shape, to: Shape, place: string): readonly string[] {
    const [one, other] = [whole(from, sent), whole(to, read)];
    const cant = () => [
      `${place}: ${sender} can send ${say(from)}, and ${reader} takes only ${say(to)}.`,
    ];
    const kinds = one.anyOf ?? one.oneOf;
    if (kinds) return kinds.flatMap((kind) => compare(kind, to, place));
    const takes = other.anyOf ?? other.oneOf;
    if (takes) {
      const tries = takes.map((kind) => compare(from, kind, place));
      if (tries.some((found) => found.length === 0)) return [];
      // With one that is close, what is wrong inside of it says more.
      const [closest] = takes
        .flatMap((kind, index) => (isSameKind(one, whole(kind, read)) ? [tries[index] ?? []] : []))
        .toSorted((some, others) => some.length - others.length);
      return closest ?? cant();
    }
    const values = one.enum ?? (one.const === undefined ? undefined : [one.const]);
    const known = other.enum ?? (other.const === undefined ? undefined : [other.const]);
    if (known) {
      const strange = values?.filter((value) => !known.includes(value));
      if (!strange) return cant();
      return strange.map(
        (value) =>
          `${place}: ${sender} can send ${JSON.stringify(value)}, and ${reader} doesn't know it.`,
      );
    }
    if (other.type === undefined) return [];
    if (one.type !== other.type && !(one.type === "integer" && other.type === "number"))
      return cant();
    return [...limits(one, other, place), ...parts(one, other, place), ...items(one, other, place)];
  }

  function limits(one: Shape, other: Shape, place: string) {
    return Object.entries(other).flatMap(([name, wanted]) => {
      if (structure.has(name)) return [];
      const given = one[name];
      const isFine =
        isLimit(name) && Predicate.isNumber(given) && Predicate.isNumber(wanted)
          ? looser[name](given, wanted)
          : JSON.stringify(given) === JSON.stringify(wanted);
      return isFine
        ? []
        : [`${place}: ${reader} has the limit ${name} ${JSON.stringify(wanted)} for ${sender}.`];
    });
  }

  function parts(one: Shape, other: Shape, place: string) {
    const [given, wanted] = [one.properties ?? {}, other.properties ?? {}];
    const isSure = (shape: Shape, name: string) => shape.required?.includes(name) === true;
    const missing = Object.keys(wanted).flatMap((name) => {
      if (!isSure(other, name) || isSure(one, name)) return [];
      return [
        name in given
          ? `${place}.${name}: ${reader} needs it, and ${sender} can leave it out.`
          : `${place}.${name}: ${reader} needs it, and ${sender} doesn't have it.`,
      ];
    });
    const inside = Object.entries(given).flatMap(([name, shape]) => {
      const known = wanted[name] ?? restOf(other);
      if (known) return compare(shape, known, `${place}.${name}`);
      return isStrict ? [`${place}.${name}: ${sender} can send it, and ${reader} refuses it.`] : [];
    });
    const [rest, known] = [restOf(one), restOf(other)];
    const others = !rest
      ? []
      : known
        ? compare(rest, known, `${place}.*`)
        : isStrict
          ? [`${place}: ${sender} can send any names, and ${reader} takes only its own.`]
          : [];
    const names =
      rest && known && other.propertyNames
        ? compare(one.propertyNames ?? { type: "string" }, other.propertyNames, `${place}, a name`)
        : [];
    return [...missing, ...inside, ...others, ...names];
  }

  function items(one: Shape, other: Shape, place: string) {
    const [given, wanted] = [one.prefixItems ?? [], other.prefixItems ?? []];
    const length = Math.max(given.length, wanted.length);
    const each = Array.from({ length }, (_, index) => {
      const [from, to] = [given[index] ?? one.items, wanted[index] ?? other.items];
      return from && to ? compare(from, to, `${place}[${index}]`) : [];
    });
    return [
      ...each.flat(),
      ...(one.items && other.items ? compare(one.items, other.items, `${place}[]`) : []),
    ];
  }

  return [...new Set(compare(sent.shape, read.shape, ""))].map((problem) =>
    problem.replace(/^\./u, ""),
  );
}

/** What a record has under any name. Effect writes `true` for an object that has only its own names. */
const restOf = ({ additionalProperties: rest = {} }: Shape) =>
  Predicate.isBoolean(rest) ? undefined : rest;

/**
 * Whether they are two versions of the same kind of thing, such as a price that got another part. A
 * name with a fixed value says the kind, such as `change: "delete"`.
 */
function isSameKind(one: Shape, other: Shape) {
  if (one.type !== other.type) return false;
  if (one.type !== "object") return true;
  const [mine, theirs] = [one.properties ?? {}, other.properties ?? {}];
  const tagIn = (shape: Shape | undefined) =>
    shape?.const ?? (shape?.enum?.length === 1 ? shape.enum[0] : undefined);
  const shared = Object.keys(mine).filter((name) => name in theirs);
  const tags = shared.filter((name) => tagIn(mine[name]) !== undefined);
  return tags.length
    ? tags.every((name) => tagIn(mine[name]) === tagIn(theirs[name]))
    : shared.length > 0;
}
