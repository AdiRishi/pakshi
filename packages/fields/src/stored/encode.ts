import { type FieldDefinition, type Fields, isLeftEmpty } from "@repo/definition";
import { TranscriptLines } from "@repo/definition/schema";
import { isSafeLink, wireMoney, wordsIn, type Json } from "@repo/definition/wire";
import { Files, type Accepts } from "@repo/files";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { toAddress } from "../address.ts";
import { countProblem, problemsIn } from "../checking/check.ts";
import {
  checkId,
  inside,
  itemOf,
  partOf,
  problemAt,
  type Place,
  type Problem,
} from "../checking/problems.ts";
import { storedPrice } from "../money.ts";
import {
  changeLinks,
  changeParts,
  linkTo,
  linksIn,
  partsIn,
  type Part,
} from "../text/rich-text.ts";
import { toSlug } from "../text/slugs.ts";
import { decodeSubtitles, readSubtitles, toWebVtt, writeSubtitles } from "../text/subtitles.ts";
import { acceptsOf, anImage, anyFile, misfit } from "./accepts.ts";
import { itemDetails } from "./decode.ts";
import { keyOf } from "./keys.ts";
import { toAmount, toScalar } from "./scalars.ts";
import type { Stored, StoredValue, Values } from "./values.ts";

const readList = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readObject = Schema.decodeUnknownOption(Schema.JsonObject);
const readKept = Schema.decodeUnknownOption(Schema.Struct({ $json: Schema.Json }));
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
      lines: TranscriptLines,
      plain: Schema.String,
    }),
  }),
);
const readLines = Schema.decodeUnknownOption(Schema.Struct({ $lines: TranscriptLines }));
const readText = Schema.decodeUnknownOption(
  Schema.Struct({ $text: Schema.Struct({ document: Schema.JsonObject }) }),
);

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
  return named.flatMap(({ id, place, accepts }) => {
    const file = found.get(id);
    if (!file) return [problemAt(place, { is: "file gone" })];
    const why = misfit(file, accepts);
    if (!why) return [];
    const what = {
      picture: "needs a picture.",
      type: `needs a file of the type ${accepts.types?.join(" or ")}.`,
      size: `can have a file of ${accepts.maxMb} MB.`,
    }[why];
    return [problemAt(place, { is: "other", what })];
  });
});

/** A subtitle file that came along, or that somebody uploaded a moment ago, or lines that they wrote. */
const subtitlesIn = Effect.fnUntraced(function* (value: Json) {
  const written = Option.getOrUndefined(readLines(value))?.$lines;
  if (written) return writeSubtitles(written.filter(({ text }) => text.trim()));
  const upload = Option.getOrUndefined(readUpload(value));
  if (upload) {
    const file = yield* uploaded(upload.$file);
    return decodeSubtitles(yield* Effect.promise(() => file.arrayBuffer()));
  }
  const file = Option.getOrUndefined(readFile(value))?.$stored;
  const bytes = file && (yield* (yield* Files).readBytes(file.id));
  return bytes && decodeSubtitles(bytes);
});

function fileEncoder(problems: Problem[]) {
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
      Effect.catchTag("Refusal", ({ message, says = message, fix }) => {
        problems.push(problemAt(place, { is: "refused file", why: says, fix }));
        return Effect.succeed("");
      }),
    );

  const encodeFile = Effect.fnUntraced(function* (value: Json, place: Place, accepts: Accepts) {
    const upload = Option.getOrUndefined(readUpload(value));
    if (upload) {
      const id = yield* saveAt(place, upload.$file, accepts);
      return accepts.image ? [id, ""] : id;
    }
    const image = accepts.image ? Option.getOrUndefined(readImage(value))?.$image : undefined;
    const id = accepts.image ? image?.id : Option.getOrUndefined(readFile(value))?.$stored.id;
    if (id === undefined) return undefined;
    named.push({ id, accepts, place });
    return image ? [id, image.alt ?? ""] : id;
  });

  const encodeTranscript = Effect.fnUntraced(function* (value: Json) {
    const known = Option.getOrUndefined(readTranscript(value))?.$transcript;
    if (known) return [known.id, known.lines, known.plain];
    const text = yield* subtitlesIn(value);
    if (text === undefined) return undefined;
    const lines = readSubtitles(text);
    if (!lines.length) return undefined;
    const file = new File([toWebVtt(text)], "subtitles.vtt", { type: "text/vtt" });
    const id = yield* save(file, { ...anyFile, types: ["text/vtt"] });
    return [id, lines, lines.map(({ text: words }) => words).join(" ")];
  });
  return { uploads, named, encodeFile, encodeTranscript };
}

/**
 * Turns values of the wire into what is stored. It only looks at the kind of each value, and
 * `problemsIn` looks at the rest, so that staff can save a draft that isn't finished. `uploads` are
 * the files that came with these values. Whatever else they name was there before.
 */
export const encode = Effect.fnUntraced(function* (
  fields: Fields,
  values: Values,
  mode?:
    | "edit"
    | {
        readonly aligned: ReadonlyMap<string, Stored> | undefined;
        /** IDs created for this import can be shared by unfinished translations. */
        readonly generated: Set<string> | undefined;
      },
) {
  const draft = mode === "edit" ? undefined : mode;
  const [language] = (yield* Call).release.definition.languages;
  const problems: Problem[] = [];
  const { uploads, named, encodeFile, encodeTranscript } = fileEncoder(problems);

  const encodeFields = Effect.fnUntraced(function* (
    fields: Fields,
    values: Values,
    place: Place,
  ): Effect.fn.Return<Stored, Refusal, Files | Call> {
    const stored: [string, StoredValue][] = [];
    for (const [name, value] of Object.entries(values)) {
      const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
      const here = inside(place, name, field ?? {});
      const report = (what: string) => problems.push(problemAt(here, { is: "other", what }));
      if (!field) report(`isn't a field. There are ${Object.keys(fields).join(", ")}.`);
      else if (field.kind === "privateLink") report("is made by Pakshi. Leave it out.");
      else {
        const encoded = value === null ? null : yield* encodeValue(field, value, here);
        if (encoded === undefined) problems.push(problemAt(here, { is: "another kind", field }));
        else stored.push([keyOf(name, field), encoded]);
      }
    }
    return Object.fromEntries(stored);
  });

  const encodeItems = Effect.fnUntraced(function* (
    field: Extract<FieldDefinition, { kind: "list" | "blocks" }>,
    value: Json,
    place: Place,
  ): Effect.fn.Return<readonly Json[] | undefined, Refusal, Files | Call> {
    const items = Option.getOrUndefined(readList(value));
    if (!items) return undefined;
    const encoded: Json[] = [];
    const outsideLimits = countProblem(field, items.length);
    const ids = new Set<string>();
    for (const [index, row] of items.entries()) {
      const { id: given, ...values } = row;
      const details = itemDetails(field, row);
      const item = itemOf(place, field, index, details.type);
      const { type, ...rest } = values;
      let fields: Fields;
      if (field.kind === "list") fields = field.fields;
      else {
        if (!Predicate.isString(type) || !details.fields) {
          const what = `needs a type: ${Object.keys(field.types).join(", ")}.`;
          problems.push(problemAt(item, { is: "other", what }));
          continue;
        }
        fields = details.fields;
      }
      const body = yield* encodeFields(fields, field.kind === "list" ? values : rest, item);
      const aligned = draft?.aligned?.get(item.map(({ name }) => name).join("."));
      // Untranslated items can lack words. Neither side can claim an exception by position.
      const generated = draft?.generated;
      const needsId =
        aligned &&
        !generated?.has(details.id) &&
        (outsideLimits ||
          [aligned, body].some((values) =>
            problemsIn(fields, values).some(({ reason }) => reason.is !== "required"),
          ));
      // A different ID here would discard words already supplied in this import.
      if (needsId && generated)
        problems.push(
          problemAt(item, {
            is: "other",
            what: "needs its item ID in every translation to keep an earlier value.",
          }),
        );
      const id = Predicate.isString(given) && !needsId ? given : crypto.randomUUID();
      if (given === undefined) generated?.add(id);
      checkId(ids, id, item, problems);
      encoded.push({ id, ...(field.kind === "blocks" && { type }), ...body });
    }
    return encoded;
  });

  /** A picture that nobody has chosen yet stays empty, and so does a block that the site dropped. */
  const encodePart = Effect.fnUntraced(function* (
    field: Extract<FieldDefinition, { kind: "richText" }>,
    { type, attrs }: Part,
    place: Place,
  ): Effect.fn.Return<Json, Refusal, Files | Call> {
    if (type === "image")
      return { image: (yield* encodeFile(attrs.image, place, anImage)) ?? null };
    const { fields } = itemDetails(field, attrs);
    return { ...attrs, values: fields ? yield* encodeFields(fields, attrs.values, place) : {} };
  });

  const encodeValue = Effect.fnUntraced(function* (
    field: FieldDefinition,
    value: Json,
    place: Place,
  ): Effect.fn.Return<StoredValue | undefined, Refusal, Files | Call> {
    switch (field.kind) {
      case "list":
      case "blocks":
        return yield* encodeItems(field, value, place);
      case "group": {
        const given = Option.getOrUndefined(readObject(value));
        return given && [yield* encodeFields(field.fields, given, place)];
      }
      case "address":
        return field.optional && isLeftEmpty(field, value) ? null : toAddress(value);
      case "json": {
        const kept = Option.getOrUndefined(readKept(value));
        return kept && [kept.$json];
      }
      case "link": {
        // A draft can hold one that nobody has finished typing, and `problemsIn` stops it later.
        if (!Predicate.isString(value)) return undefined;
        const id = (yield* (yield* Files).idsAt([value])).get(value);
        return id === undefined ? value : linkTo(id, value);
      }
      case "image":
      case "file":
        return yield* encodeFile(value, place, acceptsOf(field));
      case "transcript":
        return yield* encodeTranscript(value);
      case "richText": {
        const text = Option.getOrUndefined(readText(value))?.$text;
        if (!text) return undefined;
        const links = linksIn(text.document);
        if (!links.every(isSafeLink))
          problems.push(problemAt(place, { is: "badly written", format: "url" }));
        const ids = new Set<string>();
        const parts = yield* Effect.forEach(partsIn(text.document), (part, index) => {
          const here = partOf(place, index, field, part);
          if (part.type === "block") checkId(ids, part.attrs.id, here, problems);
          return encodePart(field, part, here);
        });
        // By its ID, a file counts as used here, and the link still opens it after a replacement.
        const files = yield* (yield* Files).idsAt(links);
        const linked = changeLinks(text.document, (link) => {
          const id = files.get(link);
          return id === undefined ? link : linkTo(id, link);
        });
        const document = changeParts(linked, (_, index) => parts[index] ?? null);
        return [document, wordsIn(document)];
      }
      case "amount": {
        const amount = toAmount(mode ? undefined : field.currencies, value);
        return amount && [...amount];
      }
      case "price": {
        const written = Option.getOrUndefined(readObject(value)) ?? {};
        // In the order of the field, so that the same price is always the same value. A draft may
        // lack a currency. Whoever publishes it, or writes a record, hears which one.
        const amounts = field.currencies.flatMap((currency) => {
          const read = toAmount([currency], written[currency] ?? null);
          return read ? [wireMoney(...read)] : [];
        });
        return amounts.length && amounts.length === Object.keys(written).length
          ? storedPrice(amounts)
          : undefined;
      }
      case "slug":
        return Predicate.isString(value) ? toSlug(value) || undefined : undefined;
      case "select":
      case "reference": {
        if (!field.many) return toScalar(field, value, language);
        if (!Array.isArray(value) || !value.every(Predicate.isString)) return undefined;
        return [...new Set(value)];
      }
      default:
        return toScalar(field, value, language);
    }
  });

  const stored = yield* encodeFields(fields, values, []);
  return { stored, uploads, problems: [...problems, ...(yield* wrongFiles(named))] };
});
