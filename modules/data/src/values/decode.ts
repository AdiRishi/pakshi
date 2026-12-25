import type { FieldDefinition, Fields, Json, StoredFile, StoredImage } from "@repo/definition";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import { keyOf } from "../schema/layout.ts";
import type { Stored } from "./encode.ts";
import { fallbackOf, fromScalar, isOptional, textOf } from "./scalars.ts";

const orNothing = <A>(schema: Schema.Codec<A, unknown>) => {
  const decode = Schema.decodeUnknownOption(schema);
  return (value: Json) => Option.getOrUndefined(decode(value));
};
const readImage = orNothing(Schema.Tuple([Schema.String, Schema.String]));
export const readText = orNothing(Schema.Tuple([Schema.Json, Schema.String]));
const readLines = Schema.Array(Schema.Struct({ at: Schema.Finite, text: Schema.String }));
export const readTranscript = orNothing(Schema.Tuple([Schema.String, readLines, Schema.String]));
export const readItems = orNothing(Schema.Array(Schema.JsonObject));
const readObject = orNothing(Schema.JsonObject);

export type FoundFile = StoredFile & Pick<StoredImage, "width" | "height">;

export interface FileUse {
  readonly id: string;
  readonly private: boolean;
}

/** The value of a field, or what stands in for it in an entry that was saved without it. */
export const storedOr = (name: string, field: FieldDefinition, stored: Stored): Json =>
  stored[keyOf(name, field)] ?? (isOptional(field) ? null : (fallbackOf(field) ?? null));

/** The files that these values name. */
export function filesIn(fields: Fields, stored: Stored, isPrivate = false): readonly FileUse[] {
  return Object.entries(fields).flatMap(([name, field]): readonly FileUse[] => {
    const value = stored[keyOf(name, field)] ?? null;
    if (value === null) return [];
    const hidden = isPrivate || ("private" in field && field.private === true);
    switch (field.kind) {
      case "file":
        return [{ id: textOf(value), private: hidden }];
      case "image":
        return [{ id: readImage(value)?.[0] ?? "", private: hidden }];
      case "transcript":
        return [{ id: readTranscript(value)?.[0] ?? "", private: hidden }];
      case "richText":
        return filesInDocument(value).map((id) => ({ id, private: hidden }));
      case "list":
      case "blocks":
        return (readItems(value) ?? []).flatMap((item) =>
          filesIn(insideOf(field, item), item, hidden),
        );
      default:
        return [];
    }
  });
}

export const insideOf = (
  field: Extract<FieldDefinition, { kind: "list" | "blocks" }>,
  item: Stored,
): Fields => (field.kind === "list" ? field.fields : (field.types[textOf(item.type)] ?? {}));

function filesInDocument(value: Json): readonly string[] {
  if (Array.isArray(value)) return value.flatMap(filesInDocument);
  const object = readObject(value);
  if (!object) return [];
  const image = object.$image === undefined ? undefined : readImage(object.$image);
  if (image) return [image[0]];
  if (Predicate.isString(object.$stored)) return [object.$stored];
  return Object.values(object).flatMap(filesInDocument);
}

interface Decoding {
  readonly withPrivate: boolean;
  /** Without it, transcripts are left out, because an hour of speech is long. */
  readonly whole: boolean;
  readonly fileOf: (use: FileUse) => FoundFile | undefined;
}

/** Turns stored values into those of the wire. It never fails, whatever an old release saved. */
export function decode(fields: Fields, stored: Stored, options: Decoding, isPrivate = false): Row {
  const { withPrivate, whole, fileOf } = options;

  const decodeImage = (value: Json, hidden: boolean): Json => {
    const [id = "", alt = ""] = readImage(value) ?? [];
    const file = fileOf({ id, private: hidden });
    if (!file) return null;
    const { url, width, height } = file;
    return { $image: { id, url, alt, width, height } };
  };
  const decodeFile = (id: string, hidden: boolean): Json => {
    const file = fileOf({ id, private: hidden });
    if (!file) return null;
    const { url, name, type, bytes } = file;
    return { $stored: { id, url, name, type, bytes } };
  };
  const decodeDocument = (value: Json, hidden: boolean): Json => {
    if (Array.isArray(value)) return value.map((inside) => decodeDocument(inside, hidden));
    const object = readObject(value);
    if (!object) return value;
    if (object.$image !== undefined) return decodeImage(object.$image, hidden);
    if (Predicate.isString(object.$stored)) return decodeFile(object.$stored, hidden);
    return Object.fromEntries(
      Object.entries(object).map(([key, inside]) => [key, decodeDocument(inside, hidden)]),
    );
  };

  const decodeValue = (field: FieldDefinition, value: Json, hidden: boolean): Json => {
    switch (field.kind) {
      case "image":
        return decodeImage(value, hidden);
      case "file":
        return decodeFile(textOf(value), hidden);
      case "transcript": {
        const [id = "", lines = [], plain = ""] = readTranscript(value) ?? [];
        const url = fileOf({ id, private: hidden })?.url ?? "";
        return { $transcript: { lines, plain, url } };
      }
      case "richText": {
        const [document = null, plain = ""] = readText(value) ?? [];
        return { $text: { document: decodeDocument(document, hidden), plain } };
      }
      case "privateLink": {
        const token = textOf(value);
        return { $link: { token, url: field.path.replace("$token", token) } };
      }
      case "list":
      case "blocks":
        return (readItems(value) ?? []).map((item) => {
          const inside = decode(insideOf(field, item), item, options, hidden);
          const { id = "", type = "" } = item;
          return field.kind === "list" ? { id, ...inside } : { id, type, ...inside };
        });
      case "select":
      case "reference":
        return value;
      default:
        return fromScalar(field, value);
    }
  };

  const values = Object.entries(fields).flatMap(([name, field]): [string, Json][] => {
    const isSecret = field.kind === "privateLink" || ("private" in field && field.private === true);
    if ((isSecret && !withPrivate) || (field.kind === "transcript" && !whole)) return [];
    const value = storedOr(name, field, stored);
    return [[name, value === null ? null : decodeValue(field, value, isPrivate || isSecret)]];
  });
  return Object.fromEntries(values);
}
