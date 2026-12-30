import { isOptional, type FieldDefinition, type Fields } from "@repo/definition";
import { nameWithOwner, type Json } from "@repo/definition/wire";
import type { JsonObject } from "@repo/module/site";

import { decodeObject, isList, isObject, isWireValue } from "../data/decode.ts";
import { RefusalError } from "../refusal.ts";
import type { Scope } from "../scope.ts";
import { eventForOwner, type EventValues } from "./events.ts";

function incompatible(path: string): never {
  throw new RefusalError({
    code: "condition",
    message: `The saved event does not match ${path}. Restore a compatible handler before retrying.`,
  });
}

/** Check the saved wire values before decoding removes the distinction between JSON and field types. */
export function eventForHandler(scope: Scope, event: string, input: JsonObject): EventValues {
  const { definition, extension } = scope;
  if (typeof input.eventId !== "string") incompatible(`${event}.eventId`);
  const custom = definition.events?.[event];
  if (custom) return decodeObject(snapshot(custom.fields, input, event, "custom"));

  switch (event) {
    case "form.submitted":
    case "content.published": {
      // These two events already carry the name the extension uses.
      const name = input.collection;
      if (typeof name !== "string") incompatible(`${event}.collection`);
      const collection = definition.collections[nameWithOwner(name, extension)];
      if (event === "form.submitted") {
        if (collection?.made !== "form") incompatible(name);
        return decodeObject({
          ...input,
          record: snapshot(collection.fields, input.record, name, "record"),
        });
      }
      if (collection?.made !== "content" && collection?.made !== "single") incompatible(name);
      return decodeObject({
        ...input,
        entry: snapshot(collection.fields, input.entry, name, "record"),
      });
    }
    case "product.published":
    case "product.unpublished":
      return decodeObject({
        ...input,
        product: snapshot(definition.shop?.fields ?? {}, input.product, "product", "public"),
      });
    case "account.joined":
    case "account.created":
    case "access.started":
    case "access.ended": {
      const partial =
        event === "access.started" ||
        event === "access.ended" ||
        (event === "account.created" && input.needsDetails === true);
      const account = snapshot(
        definition.accounts?.fields ?? {},
        input.account,
        "account",
        partial ? "partial" : "public",
      );
      if (!partial) {
        for (const part of definition.accounts?.required ?? [])
          if (typeof account[part] !== "string") incompatible(`account.${part}`);
      }
      return eventForOwner(scope, decodeObject({ ...input, account }));
    }
    case "payment.paid":
    case "payment.refunded":
    case "subscription.ended": {
      const key = event === "payment.paid" ? "created" : "removed";
      const lists = input[key];
      if (!isObject(lists)) incompatible(`${event}.${key}`);
      const records = Object.fromEntries(
        Object.entries(lists).map(([name, rows]) => {
          const collection = definition.collections[name];
          if (collection?.made !== "records" || !isList(rows)) incompatible(`${key}.${name}`);
          return [
            name,
            rows.map((row, i) => snapshot(collection.fields, row, `${name}[${i}]`, "record")),
          ];
        }),
      );
      return eventForOwner(scope, decodeObject({ ...input, [key]: records }));
    }
    default:
      return eventForOwner(scope, decodeObject(input));
  }
}

type Source = "custom" | "record" | "public" | "partial";

function snapshot(
  fields: Fields,
  input: Json | undefined,
  path: string,
  source: Source,
): JsonObject {
  if (!isObject(input) || isWireValue(input)) incompatible(path);
  const result = { ...input };
  for (const [name, field] of Object.entries(fields)) {
    if (
      (source === "public" || source === "partial") &&
      (field.kind === "privateLink" || ("private" in field && field.private))
    ) {
      delete result[name];
      continue;
    }
    const value = input[name];
    if (source === "partial" && value == null) continue;
    result[name] = savedValue(field, value, `${path}.${name}`, source);
  }
  return result;
}

const strings = (value: Json | undefined) =>
  isList(value) && value.every((part) => typeof part === "string");

function amount(value: Json, currency?: string) {
  return (
    isObject(value) &&
    isWireValue(value) &&
    "$money" in value &&
    (currency === undefined || value.$money[1] === currency)
  );
}

function savedValue(
  field: FieldDefinition,
  value: Json | undefined,
  path: string,
  source: Source,
): Json {
  if (value == null) {
    if (
      value === null &&
      (field.kind === "link" || (field.kind === "transcript" && field.from !== undefined))
    )
      return null;
    if (!isOptional(field)) incompatible(path);
    return field.kind === "list" || field.kind === "blocks" ? [] : null;
  }
  const wire = isObject(value) && isWireValue(value) ? value : undefined;
  switch (field.kind) {
    case "group":
      return snapshot(field.fields, value, path, source);
    case "list":
    case "blocks":
      if (!isList(value)) incompatible(path);
      return value.map((item, i) => {
        const at = `${path}[${i}]`;
        if (!isObject(item) || typeof item.id !== "string") incompatible(at);
        if (field.kind === "list") return snapshot(field.fields, item, at, source);
        const fields =
          typeof item.type === "string" &&
          Object.hasOwn(field.types, item.type) &&
          field.types[item.type];
        if (!fields) incompatible(`${at}.type`);
        return snapshot(fields, item, at, source);
      });
    case "select":
    case "reference":
      return (field.many ? strings(value) : typeof value === "string") ? value : incompatible(path);
    case "text":
    case "slug":
    case "account":
    case "date":
    case "time":
      return typeof value === "string" ? value : incompatible(path);
    case "number":
    case "boolean":
      return typeof value === field.kind ? value : incompatible(path);
    case "amount":
    case "money":
      return amount(value, field.kind === "money" ? field.currency : undefined)
        ? value
        : incompatible(path);
    case "price":
      if (source !== "custom") return amount(value) ? value : incompatible(path);
      if (!isObject(value) || !Object.keys(value).length) incompatible(path);
      for (const [code, price] of Object.entries(value))
        if (!amount(price, code)) incompatible(`${path}.${code}`);
      return value;
    case "address":
      return isObject(value) &&
        strings(value.lines) &&
        ["name", "line1", "line2", "city", "region", "postcode", "country", "phone"].every(
          (part) => typeof value[part] === "string",
        )
        ? value
        : incompatible(path);
    case "datetime":
      return wire && "$date" in wire ? value : incompatible(path);
    case "json":
      return wire && "$json" in wire ? value : incompatible(path);
    case "image":
      return wire && "$image" in wire ? value : incompatible(path);
    case "file":
      return wire && "$stored" in wire ? value : incompatible(path);
    case "transcript":
      return wire && "$transcript" in wire ? value : incompatible(path);
    case "privateLink":
      return wire && "$link" in wire ? value : incompatible(path);
    case "link":
      return typeof value === "string" || (wire && "$path" in wire) ? value : incompatible(path);
    case "richText": {
      if (!wire || !("$text" in wire)) incompatible(path);
      const { document, plain } = wire.$text;
      if (!isObject(document) || document.type !== "doc") incompatible(path);
      return { $text: { plain, document: textNode(document, field.blocks ?? {}, path, source) } };
    }
  }
}

function textNode(
  node: Json,
  blocks: Readonly<Record<string, Fields>>,
  path: string,
  source: Source,
): Json {
  if (!isObject(node)) incompatible(path);
  if (node.type === "block") {
    const { attrs } = node;
    if (!isObject(attrs) || typeof attrs.id !== "string" || typeof attrs.block !== "string")
      incompatible(path);
    const fields = Object.hasOwn(blocks, attrs.block) && blocks[attrs.block];
    if (!fields) incompatible(path);
    return { ...node, attrs: { ...attrs, values: snapshot(fields, attrs.values, path, source) } };
  }
  if (node.content === undefined) return node;
  if (!isList(node.content)) incompatible(path);
  const content = node.content.map((child, i) => textNode(child, blocks, `${path}[${i}]`, source));
  return { ...node, content };
}
