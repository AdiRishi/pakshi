import type { FieldDefinition, Fields, Json } from "@repo/definition";
import { Files, type Accepts } from "@repo/files";
import { Call, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import { keyOf } from "../schema/layout.ts";
import { plainText } from "./rich-text.ts";
import { describeValue, toScalar } from "./scalars.ts";
import { toSlug } from "./slugs.ts";
import { decodeSubtitles, readSubtitles, toWebVtt } from "./subtitles.ts";

/**
 * Values as they are stored, by their key. Lists hold objects of the same kind. A picture is
 * `[id, alt]`, a formatted text `[document, words]` and a transcript `[file, lines, words]`: they
 * aren't objects, because SQLite's `json_patch` would mix the old one with the new one.
 */
export type Stored = { readonly [key: string]: Json };

export interface Problem {
  readonly code: "invalid" | "out_of_range";
  /** The field of the collection, also when the mistake is deep inside it. */
  readonly field: string;
  readonly message: string;
}

const readObject = Schema.decodeUnknownOption(Schema.JsonObject);
const readList = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readUpload = Schema.decodeUnknownOption(Schema.Struct({ $file: Schema.Int }));
const readImage = Schema.decodeUnknownOption(
  Schema.Struct({
    $image: Schema.Struct({ id: Schema.String, alt: Schema.optionalKey(Schema.String) }),
  }),
);
const readFile = Schema.decodeUnknownOption(
  Schema.Struct({ $stored: Schema.Struct({ id: Schema.String }) }),
);
const readText = Schema.decodeUnknownOption(
  Schema.Struct({ $text: Schema.Struct({ document: Schema.JsonObject }) }),
);

const anImage: Accepts = { image: true };
const anyFile: Accepts = { image: false };

const accepts = (field: FieldDefinition): Accepts =>
  field.kind === "file"
    ? {
        ...anyFile,
        ...(field.types ? { types: field.types } : undefined),
        ...(field.maxMb === undefined ? undefined : { maxMb: field.maxMb }),
      }
    : anImage;

const uploaded = Effect.fnUntraced(function* (place: number) {
  const file = (yield* Call).files[place];
  if (file) return file;
  return yield* new Refusal({ code: "invalid", message: `File ${place} didn't arrive.` });
});

const saveUpload = Effect.fnUntraced(function* (place: number, accepted: Accepts) {
  return yield* (yield* Files).save(yield* uploaded(place), accepted);
});

/** The pictures in a formatted text can be anywhere in it, also inside the site's own blocks. */
const encodeDocument = Effect.fnUntraced(function* (
  value: Json,
): Effect.fn.Return<Json, Refusal, Files | Call> {
  if (Array.isArray(value)) return yield* Effect.forEach(value, encodeDocument);
  const object = Option.getOrUndefined(readObject(value));
  if (!object) return value;
  const upload = Option.getOrUndefined(readUpload(value));
  if (upload) return { $image: [yield* saveUpload(upload.$file, anImage), ""] };
  const image = Option.getOrUndefined(readImage(value));
  if (image) return { $image: [image.$image.id, image.$image.alt ?? ""] };
  const file = Option.getOrUndefined(readFile(value));
  if (file) return { $stored: file.$stored.id };
  const entries = yield* Effect.forEach(Object.entries(object), ([key, inside]) =>
    Effect.map(encodeDocument(inside), (encoded) => [key, encoded] as const),
  );
  return Object.fromEntries(entries);
});

/**
 * Turns values of the wire into what is stored. It only looks at the kind of each value, and
 * `problemsIn` looks at the rest, so that staff can save a draft that isn't finished.
 */
export const encode = Effect.fnUntraced(function* (
  collection: string,
  fields: Fields,
  values: Row,
) {
  const problems: Problem[] = [];

  const encodeFields = Effect.fnUntraced(function* (
    fields: Fields,
    values: Row,
    path: string,
  ): Effect.fn.Return<Stored, Refusal, Files | Call> {
    const stored: [string, Json][] = [];
    for (const [name, value] of Object.entries(values)) {
      const place = path ? `${path}.${name}` : name;
      const report = (message: string) =>
        problems.push({ code: "invalid", field: place.split(".")[0] ?? name, message });
      const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
      if (!field)
        report(`${collection} has no ${place}. It has ${Object.keys(fields).join(", ")}.`);
      else if (field.kind === "privateLink") report(`Pakshi makes ${place} itself. Leave it out.`);
      else if (value === null) stored.push([keyOf(name, field), null]);
      else {
        const encoded = yield* encodeValue(field, value, place);
        if (encoded === undefined) report(`${collection}.${place} needs ${describeValue(field)}.`);
        else stored.push([keyOf(name, field), encoded]);
      }
    }
    return Object.fromEntries(stored);
  });

  const encodeItems = Effect.fnUntraced(function* (
    field: FieldDefinition,
    value: Json,
    path: string,
  ): Effect.fn.Return<Json | undefined, Refusal, Files | Call> {
    const items = Option.getOrUndefined(readList(value));
    if (!items) return undefined;
    const encoded: Json[] = [];
    for (const [index, { id: given, ...values }] of items.entries()) {
      const place = `${path}.${index + 1}`;
      const id = Predicate.isString(given) ? given : crypto.randomUUID();
      if (field.kind === "list") {
        encoded.push({ id, ...(yield* encodeFields(field.fields, values, place)) });
        continue;
      }
      if (field.kind !== "blocks") return undefined;
      const { type, ...rest } = values;
      const inside =
        Predicate.isString(type) && Object.hasOwn(field.types, type)
          ? field.types[type]
          : undefined;
      if (inside && type !== undefined)
        encoded.push({ id, type, ...(yield* encodeFields(inside, rest, place)) });
      else
        problems.push({
          code: "invalid",
          field: path.split(".")[0] ?? path,
          message: `${collection}.${place} needs a type: ${Object.keys(field.types).join(", ")}.`,
        });
    }
    return encoded;
  });

  const encodeValue = Effect.fnUntraced(function* (
    field: FieldDefinition,
    value: Json,
    path: string,
  ): Effect.fn.Return<Json | undefined, Refusal, Files | Call> {
    const upload = Option.getOrUndefined(readUpload(value));
    switch (field.kind) {
      case "list":
      case "blocks":
        return yield* encodeItems(field, value, path);
      case "image": {
        if (upload) return [yield* saveUpload(upload.$file, anImage), ""];
        const image = Option.getOrUndefined(readImage(value))?.$image;
        return image && [image.id, image.alt ?? ""];
      }
      case "file":
        if (upload) return yield* saveUpload(upload.$file, accepts(field));
        return Option.getOrUndefined(readFile(value))?.$stored.id;
      case "transcript": {
        if (!upload) return undefined;
        const given = yield* uploaded(upload.$file);
        const text = decodeSubtitles(yield* Effect.promise(() => given.arrayBuffer()));
        const lines = readSubtitles(text);
        if (!lines.length) return undefined;
        const file = new File([toWebVtt(text)], "subtitles.vtt", { type: "text/vtt" });
        const id = yield* (yield* Files).save(file, { ...anyFile, types: ["text/vtt"] });
        return [id, lines, lines.map(({ text: words }) => words).join(" ")];
      }
      case "richText": {
        const text = Option.getOrUndefined(readText(value))?.$text;
        return text && [yield* encodeDocument(text.document), plainText(text.document)];
      }
      case "slug":
        return Predicate.isString(value) ? toSlug(value) || undefined : undefined;
      case "select":
      case "reference": {
        if (!field.many) return toScalar(field, value);
        if (!Array.isArray(value) || !value.every(Predicate.isString)) return undefined;
        return [...new Set(value)];
      }
      default:
        return toScalar(field, value);
    }
  });

  return { stored: yield* encodeFields(fields, values, ""), problems };
});

/** Tells the caller what to correct. */
export const refuseProblems = (
  collection: string,
  problems: readonly Problem[],
): Effect.Effect<void, Refusal> => {
  if (!problems.length) return Effect.void;
  const isInvalid = problems.some(({ code }) => code === "invalid");
  return Effect.fail(
    new Refusal({
      code: isInvalid ? "invalid" : "out_of_range",
      message: problems.map(({ message }) => message).join("\n"),
      collection,
      fields: [...new Set(problems.map(({ field }) => field))],
    }),
  );
};
