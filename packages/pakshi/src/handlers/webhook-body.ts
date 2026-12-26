import type { FieldDefinition, Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { JsonObject } from "@repo/module/site";

export const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (value: Json): value is readonly Json[] => Array.isArray(value);

/** JavaScript would round a whole number above 2^53, so it stays the text that the sender wrote. */
const keepExact = <Found>(_: string, value: Found, { source }: { readonly source?: string } = {}) =>
  typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)
    ? (source ?? value)
    : value;

/** The text in the bytes, in the encoding that the sender says. A mark at its beginning isn't part of it. */
function textIn(bytes: Uint8Array<ArrayBuffer>, headers: Headers) {
  const said = /charset="?([^";]+)/iu.exec(headers.get("Content-Type") ?? "")?.[1];
  try {
    return new TextDecoder(said ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** The JSON that somebody sent, or its text if it isn't JSON. */
export function readBody(bytes: Uint8Array<ArrayBuffer>, headers: Headers): Json {
  const text = textIn(bytes, headers);
  try {
    return JSON.parse(text, keepExact);
  } catch {
    return text;
  }
}

function pickOne(field: FieldDefinition, value: Json): Json {
  if (field.kind === "group" && isObject(value)) return pick(field.fields, value);
  if (field.kind === "list" && isList(value))
    return value.map((item) => {
      if (!isObject(item)) return item;
      const { id } = item;
      const hasId = typeof id === "string" || typeof id === "number";
      // An item of Pakshi has an ID that is a text. Without one from the sender, it would get a new one.
      return { ...pick(field.fields, item), ...(hasId && { id: String(id) }) };
    });
  return value;
}

/** What is in the fields, at every depth. Each service adds to its messages, and nobody named the rest. */
export const pick = (fields: Fields, body: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const value = body[name];
      return value === undefined ? [] : [[name, pickOne(field, value)]];
    }),
  );
