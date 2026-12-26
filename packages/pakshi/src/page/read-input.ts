import type { Fields } from "@repo/definition";
import type { ValueObject } from "@repo/module/site";

import type { Context } from "../calling/context.ts";
import { encodeFields } from "../data/encode.ts";
import { isRefusal, RefusalError } from "../refusal.ts";
import { checkSimple } from "./check-simple.ts";
import { isObject, loosen } from "./loosen.ts";

/** Anybody can send anything here, also something that its field has no form for. */
function encode(fields: Fields, values: ValueObject) {
  try {
    const encoded = encodeFields(fields, values, { name: "input", files: [] });
    // What JSON has no form for, such as a BigInt, throws here and not on its way to the Runtime.
    JSON.stringify(encoded);
    return encoded;
  } catch (error) {
    if (isRefusal(error)) throw error;
    throw new RefusalError({
      code: "invalid",
      message: "The input doesn't have the form of its fields.",
    });
  }
}

/**
 * Gives `run` its input, or throws a refusal that says what is wrong with each part. A name that isn't
 * a field is left out.
 */
export async function readInput(
  { site }: Pick<Context, "site">,
  fields: Fields,
  sent: ValueObject | null | undefined,
): Promise<ValueObject> {
  const given = isObject(sent) ? sent : {};
  const known = Object.keys(fields).flatMap((name) =>
    Object.hasOwn(given, name) && given[name] !== undefined ? [[name, given[name]] as const] : [],
  );
  const values = loosen(fields, Object.fromEntries(known), site.definition.timeZone);
  const checked = checkSimple(fields, values);
  if (checked) return checked;

  const isFile = (name: string) => ["file", "image"].includes(fields[name]?.kind ?? "");
  const names = Object.keys(fields).filter(isFile);
  const files = names.flatMap((name) => {
    const file = values[name];
    return file instanceof File ? [[name, file] as const] : [];
  });
  const others = Object.entries(values).filter(([name]) => !isFile(name));
  const read = await site.ask("data.read_input", {
    fields,
    values: encode(fields, Object.fromEntries(others)),
    files: Object.fromEntries(files.map(([name, { size, type }]) => [name, { size, type }])),
  });
  return {
    ...read,
    ...Object.fromEntries(names.map((name) => [name, null])),
    ...Object.fromEntries(files),
  };
}
