import type { FieldDefinition, Fields, Json } from "@repo/definition";
import { Files, type Accepts } from "@repo/files";
import { Call, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { keyOf } from "./keys.ts";
import { inside, itemOf, problemAt, type Place, type Problem } from "./problems.ts";
import { plainText } from "./rich-text.ts";
import { toScalar } from "./scalars.ts";
import { toSlug } from "./slugs.ts";
import { decodeSubtitles, readSubtitles, toWebVtt } from "./subtitles.ts";
import type { Stored, Values } from "./values.ts";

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
const readTranscript = Schema.decodeUnknownOption(
  Schema.Struct({
    $transcript: Schema.Struct({
      id: Schema.String,
      lines: Schema.Array(Schema.Struct({ at: Schema.Finite, text: Schema.String })),
      plain: Schema.String,
    }),
  }),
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

/** A file that was uploaded before, for a field that may not take it. */
interface NamedFile {
  readonly id: string;
  readonly accepts: Accepts;
  readonly place: Place;
}

const wrongFiles = Effect.fnUntraced(function* (named: readonly NamedFile[]) {
  if (!named.length) return [];
  const ids = [...new Set(named.map(({ id }) => id))];
  const found = yield* (yield* Files).describe(ids, { private: false });
  return named.flatMap(({ id, place, accepts: { image, types, maxMb = Infinity } }) => {
    const file = found.get(id);
    const problem = (what: string) => [problemAt(place, { is: "other", what })];
    if (!file) return [problemAt(place, { is: "file gone" })];
    if (image && !file.width) return problem("needs a picture.");
    if (types && !types.includes(file.type))
      return problem(`needs a file of the type ${types.join(" or ")}.`);
    return file.bytes > maxMb * 1024 * 1024 ? problem(`can have a file of ${maxMb} MB.`) : [];
  });
});

/**
 * Turns values of the wire into what is stored. It only looks at the kind of each value, and
 * `problemsIn` looks at the rest, so that staff can save a draft that isn't finished. `uploads` are
 * the files that came with these values. Whatever else they name was there before.
 */
export const encode = Effect.fnUntraced(function* (fields: Fields, values: Values) {
  const problems: Problem[] = [];
  const named: NamedFile[] = [];
  const uploads = new Set<string>();

  const save = Effect.fnUntraced(function* (file: File, accepted: Accepts) {
    const id = yield* (yield* Files).save(file, accepted);
    uploads.add(id);
    return id;
  });

  /** The ID of the new file. If it was refused, the caller hears about it with the other mistakes. */
  const saveAt = (place: Place, upload: number, accepted: Accepts) =>
    uploaded(upload).pipe(
      Effect.flatMap((file) => save(file, accepted)),
      Effect.catchTag("Refusal", ({ message, words, fix }) => {
        const why = words ?? { en: message, fr: message };
        problems.push(problemAt(place, { is: "refused file", why, fix }));
        return Effect.succeed("");
      }),
    );

  /** The pictures in a formatted text can be anywhere in it, also inside the site's own blocks. */
  const encodeDocument = Effect.fnUntraced(function* (
    value: Json,
  ): Effect.fn.Return<Json, Refusal, Files | Call> {
    if (Array.isArray(value)) return yield* Effect.forEach(value, encodeDocument);
    const object = Option.getOrUndefined(readObject(value));
    if (!object) return value;
    const upload = Option.getOrUndefined(readUpload(value));
    if (upload) return { $image: [yield* save(yield* uploaded(upload.$file), anImage), ""] };
    const image = Option.getOrUndefined(readImage(value));
    if (image) return { $image: [image.$image.id, image.$image.alt ?? ""] };
    const file = Option.getOrUndefined(readFile(value));
    if (file) return { $stored: file.$stored.id };
    const entries = yield* Effect.forEach(Object.entries(object), ([key, part]) =>
      Effect.map(encodeDocument(part), (encoded) => [key, encoded] as const),
    );
    return Object.fromEntries(entries);
  });

  const encodeFields = Effect.fnUntraced(function* (
    fields: Fields,
    values: Values,
    place: Place,
  ): Effect.fn.Return<Stored, Refusal, Files | Call> {
    const stored: [string, Json][] = [];
    for (const [name, value] of Object.entries(values)) {
      const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
      const here = inside(place, name, field ?? {});
      const report = (what: string) => problems.push(problemAt(here, { is: "other", what }));
      if (!field) report(`isn't a field. There are ${Object.keys(fields).join(", ")}.`);
      else if (field.kind === "privateLink") report("is made by Pakshi. Leave it out.");
      else if (value === null) stored.push([keyOf(name, field), null]);
      else {
        const encoded = yield* encodeValue(field, value, here);
        if (encoded === undefined) problems.push(problemAt(here, { is: "another kind", field }));
        else stored.push([keyOf(name, field), encoded]);
      }
    }
    return Object.fromEntries(stored);
  });

  /** A subtitle file that came along, or that somebody uploaded a moment ago. */
  const subtitlesIn = Effect.fnUntraced(function* (value: Json) {
    const upload = Option.getOrUndefined(readUpload(value));
    if (upload) {
      const file = yield* uploaded(upload.$file);
      return decodeSubtitles(yield* Effect.promise(() => file.arrayBuffer()));
    }
    const file = Option.getOrUndefined(readFile(value))?.$stored;
    const bytes = file && (yield* (yield* Files).readBytes(file.id));
    return bytes && decodeSubtitles(bytes);
  });

  const encodeItems = Effect.fnUntraced(function* (
    field: FieldDefinition,
    value: Json,
    place: Place,
  ): Effect.fn.Return<Json | undefined, Refusal, Files | Call> {
    const items = Option.getOrUndefined(readList(value));
    if (!items) return undefined;
    const encoded: Json[] = [];
    for (const [index, { id: given, ...values }] of items.entries()) {
      const item = itemOf(place, index);
      const id = Predicate.isString(given) ? given : crypto.randomUUID();
      if (field.kind === "list") {
        encoded.push({ id, ...(yield* encodeFields(field.fields, values, item)) });
        continue;
      }
      if (field.kind !== "blocks") return undefined;
      const { type, ...rest } = values;
      const blockFields =
        Predicate.isString(type) && Object.hasOwn(field.types, type)
          ? field.types[type]
          : undefined;
      if (blockFields && type !== undefined)
        encoded.push({ id, type, ...(yield* encodeFields(blockFields, rest, item)) });
      else
        problems.push(
          problemAt(item, {
            is: "other",
            what: `needs a type: ${Object.keys(field.types).join(", ")}.`,
          }),
        );
    }
    return encoded;
  });

  const encodeValue = Effect.fnUntraced(function* (
    field: FieldDefinition,
    value: Json,
    place: Place,
  ): Effect.fn.Return<Json | undefined, Refusal, Files | Call> {
    const upload = Option.getOrUndefined(readUpload(value));
    switch (field.kind) {
      case "list":
      case "blocks":
        return yield* encodeItems(field, value, place);
      case "image": {
        if (upload) return [yield* saveAt(place, upload.$file, anImage), ""];
        const image = Option.getOrUndefined(readImage(value))?.$image;
        if (!image) return undefined;
        named.push({ id: image.id, accepts: anImage, place });
        return [image.id, image.alt ?? ""];
      }
      case "file": {
        if (upload) return yield* saveAt(place, upload.$file, accepts(field));
        const file = Option.getOrUndefined(readFile(value))?.$stored;
        if (!file) return undefined;
        named.push({ id: file.id, accepts: accepts(field), place });
        return file.id;
      }
      case "transcript": {
        const known = Option.getOrUndefined(readTranscript(value))?.$transcript;
        if (known) return [known.id, known.lines, known.plain];
        const text = yield* subtitlesIn(value);
        if (text === undefined) return undefined;
        const lines = readSubtitles(text);
        if (!lines.length) return undefined;
        const file = new File([toWebVtt(text)], "subtitles.vtt", { type: "text/vtt" });
        const id = yield* save(file, { ...anyFile, types: ["text/vtt"] });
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

  const stored = yield* encodeFields(fields, values, []);
  return { stored, uploads, problems: [...problems, ...(yield* wrongFiles(named))] };
});
