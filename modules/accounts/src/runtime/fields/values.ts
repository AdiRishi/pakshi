import { wireDate, wireMoney, type Json } from "@repo/definition";
import { Files, type Accepts } from "@repo/files";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Account } from "../../contract/index.ts";
import { fallbackOf, isOptional, type AccountField, type AccountFields } from "./kinds.ts";

/**
 * The site's own fields as they are stored. A day is a text, a moment is milliseconds, money is its
 * smallest unit, a picture is `[id, alt]` and a file is its ID.
 */
export type Stored = { readonly [field: string]: Json };
export const StoredFields: Schema.Codec<Stored, string> = Schema.fromJsonString(Schema.JsonObject);

/** What is wrong with a value. Developers read it in English, and visitors in their language. */
export type Fault =
  | { readonly is: "missing" }
  | { readonly is: "wrong_kind"; readonly needs: AccountField["kind"] }
  | { readonly is: "too_long"; readonly max: number }
  | { readonly is: "wrong_format"; readonly format: "email" | "url" | "phone" }
  | { readonly is: "too_precise"; readonly decimals: number }
  | { readonly is: "too_small"; readonly min: number }
  | { readonly is: "too_large"; readonly max: number }
  | { readonly is: "no_option"; readonly options: readonly string[] }
  | { readonly is: "bad_file"; readonly reason: string };
export type Faults = ReadonlyMap<string, Fault>;

const orNothing = <A>(schema: Schema.Codec<A, unknown>) => {
  const decode = Schema.decodeUnknownOption(schema);
  return (value: Json) => Option.getOrUndefined(decode(value));
};
const readMoney = orNothing(Schema.Struct({ $money: Schema.Tuple([Schema.Int, Schema.String]) }));
const readDate = orNothing(Schema.Struct({ $date: Schema.String }));
const readUpload = orNothing(Schema.Struct({ $file: Schema.Int }));
const readImage = orNothing(
  Schema.Struct({
    $image: Schema.Struct({ id: Schema.String, alt: Schema.optionalKey(Schema.String) }),
  }),
);
const readFile = orNothing(Schema.Struct({ $stored: Schema.Struct({ id: Schema.String }) }));
const readTexts = orNothing(Schema.Array(Schema.String));
const readStoredImage = orNothing(Schema.Tuple([Schema.String, Schema.String]));

const isDay = (text: string) => {
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
};

const formats = {
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/u,
  phone: /^\+?[\d\s().-]{5,}$/u,
  url: /^https?:\/\/[^\s/]+\S*$/u,
};

type Checked = { readonly value: Json } | { readonly fault: Fault };
const wrong = (fault: Fault): Checked => ({ fault });

function checkText(field: Extract<AccountField, { kind: "text" }>, value: string): Checked {
  const { maxLength = Infinity, format } = field;
  if (value.length > maxLength) return wrong({ is: "too_long", max: maxLength });
  if (format && !formats[format].test(value)) return wrong({ is: "wrong_format", format });
  return { value };
}

function checkNumber(field: Extract<AccountField, { kind: "number" }>, value: number): Checked {
  const { min = -Infinity, max = Infinity, decimals = 0 } = field;
  if (Number(value.toFixed(decimals)) !== value) return wrong({ is: "too_precise", decimals });
  if (value < min) return wrong({ is: "too_small", min });
  if (value > max) return wrong({ is: "too_large", max });
  return { value };
}

function checkOptions(options: readonly string[], chosen: readonly string[], value: Json) {
  return chosen.every((option) => options.includes(option))
    ? { value }
    : wrong({ is: "no_option", options });
}

type Uploads = readonly File[];

/** Saves an upload. Nothing uses it before the account does, so a mistake elsewhere costs nothing. */
const save = Effect.fnUntraced(function* (uploads: Uploads, place: number, accepts: Accepts) {
  const file = uploads[place];
  if (!file) return wrong({ is: "bad_file", reason: "The file didn't arrive." });
  return yield* (yield* Files).save(file, accepts).pipe(
    Effect.map((id): Checked => ({ value: accepts.image ? [id, ""] : id })),
    Effect.catch(({ message }) => Effect.succeed(wrong({ is: "bad_file", reason: message }))),
  );
});

const check = Effect.fnUntraced(function* (field: AccountField, value: Json, uploads: Uploads) {
  const unlike = wrong({ is: "wrong_kind", needs: field.kind });
  const upload = readUpload(value);
  switch (field.kind) {
    case "text":
      return Predicate.isString(value) ? checkText(field, value) : unlike;
    case "number":
      return Predicate.isNumber(value) ? checkNumber(field, value) : unlike;
    case "boolean":
      return Predicate.isBoolean(value) ? { value } : unlike;
    case "money": {
      const [minor = -1, currency] = readMoney(value)?.$money ?? [];
      return currency === field.currency && minor >= 0 ? { value: minor } : unlike;
    }
    case "date":
      return Predicate.isString(value) && isDay(value) ? { value } : unlike;
    case "datetime": {
      const time = Date.parse(readDate(value)?.$date ?? "");
      return Number.isNaN(time) ? unlike : { value: time };
    }
    case "select": {
      const chosen = field.many ? readTexts(value) : Predicate.isString(value) ? [value] : null;
      return chosen ? checkOptions(field.options, chosen, value) : unlike;
    }
    case "reference":
      return (field.many ? readTexts(value) : Predicate.isString(value)) ? { value } : unlike;
    case "image": {
      if (upload) return yield* save(uploads, upload.$file, { image: true });
      const image = readImage(value)?.$image;
      return image ? { value: [image.id, image.alt ?? ""] } : unlike;
    }
    case "file": {
      const { types, maxMb } = field;
      if (upload)
        return yield* save(uploads, upload.$file, {
          image: false,
          ...(types && { types }),
          ...(maxMb !== undefined && { maxMb }),
        });
      const file = readFile(value)?.$stored;
      return file ? { value: file.id } : unlike;
    }
  }
});

const isBlank = (value: Json) =>
  value === null || (Predicate.isString(value) && value.trim() === "");

/** Turns values of the wire into what is stored, and collects what is wrong with them. */
export const readValues = Effect.fnUntraced(function* (
  fields: AccountFields,
  values: { readonly [field: string]: Json },
  uploads: Uploads,
) {
  const stored: { [field: string]: Json } = {};
  const faults = new Map<string, Fault>();
  for (const [name, value] of Object.entries(values)) {
    const field = fields[name];
    if (!field) continue;
    if (isBlank(value)) {
      if (isOptional(field)) stored[name] = null;
      else faults.set(name, { is: "missing" });
      continue;
    }
    const checked = yield* check(field, value, uploads);
    if ("fault" in checked) faults.set(name, checked.fault);
    else stored[name] = checked.value;
  }
  return { stored, faults };
});

/** The value of a field, or what stands in for it. */
export const valueOf = (field: AccountField, stored: Json | undefined): Json =>
  stored ?? (isOptional(field) ? null : fallbackOf(field));

const fileIn = (field: AccountField, value: Json) => {
  if (field.kind === "image") return readStoredImage(value)?.[0];
  return field.kind === "file" && Predicate.isString(value) ? value : undefined;
};

/** The files that an account uses. */
export const filesIn = (fields: AccountFields, stored: Stored) =>
  Object.entries(fields).flatMap(([name, field]) => fileIn(field, stored[name] ?? null) ?? []);

type Found = Effect.Success<ReturnType<Files["Service"]["describe"]>>;

const decode = (field: AccountField, value: Json, files: Found): Json => {
  switch (field.kind) {
    case "money":
      return wireMoney(Number(value), field.currency);
    case "datetime":
      return wireDate(new Date(Number(value)));
    case "image":
    case "file": {
      const file = files.get(fileIn(field, value) ?? "");
      if (!file) return null;
      const { id, url, name, type, bytes, width, height } = file;
      return field.kind === "image"
        ? { $image: { id, url, alt: readStoredImage(value)?.[1] ?? "", width, height } }
        : { $stored: { id, url, name, type, bytes } };
    }
    default:
      return value;
  }
};

/** The site's own fields as its code sees them. It leaves out the private ones. */
export const showValues = Effect.fnUntraced(function* (
  fields: AccountFields,
  all: readonly Stored[],
) {
  const visible = Object.fromEntries(
    Object.entries(fields).filter(([, field]) => field.private !== true),
  );
  const ids = all.flatMap((stored) => filesIn(visible, stored));
  const files = ids.length
    ? yield* (yield* Files).describe(ids, { private: false })
    : new Map<never, never>();
  return all.map((stored): Account =>
    Object.fromEntries(
      Object.entries(visible).map(([name, field]) => {
        const value = valueOf(field, stored[name]);
        return [name, value === null ? null : decode(field, value, files)];
      }),
    ),
  );
});
