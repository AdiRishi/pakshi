import type { Fields } from "@repo/definition";
import type { Source } from "@repo/definition/numbers";
import type { Value, ValueObject } from "@repo/module/site";

import type { Context } from "../calling/context.ts";
import { encodeFields } from "../data/encode.ts";
import { isRefusal, RefusalError } from "../refusal.ts";
import { checkSimple } from "./check-simple.ts";
import { isObject, loosen } from "./loosen.ts";

/** Anybody can send anything here, also something that its field has no form for. */
function encode(fields: Fields, values: ValueObject) {
  // Such as a time that the clocks skip. The Runtime says so at its input.
  const unread = Object.entries(values).flatMap(([name, value]) =>
    fields[name]?.kind === "datetime" && (typeof value === "string" || typeof value === "number")
      ? [[name, value] as const]
      : [],
  );
  const left = Object.fromEntries(unread.map(([name]) => [name, undefined]));
  try {
    const encoded = {
      ...encodeFields(fields, { ...values, ...left }, { name: "input", files: [] }),
      ...Object.fromEntries(unread),
    };
    // What JSON has no form for, such as a BigInt, throws here and not on its way to the Runtime.
    JSON.stringify(encoded);
    return encoded;
  } catch (error) {
    if (isRefusal(error)) throw error;
    const isWrong = ([name, value]: [string, Value]) => {
      try {
        encodeFields(fields, { [name]: value }, { name: "input", files: [] });
        return false;
      } catch {
        return true;
      }
    };
    const [wrong = "The input"] = Object.entries({ ...values, ...left }).find(isWrong) ?? [];
    throw new RefusalError({
      code: "invalid",
      message: `${wrong} doesn't have the form that its field says.`,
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
  /** Who wrote the numbers that come as texts. */
  source: Source,
): Promise<ValueObject> {
  const given = isObject(sent) ? sent : {};
  const known = Object.keys(fields).flatMap((name) =>
    Object.hasOwn(given, name) && given[name] !== undefined ? [[name, given[name]] as const] : [],
  );
  const values = loosen(fields, Object.fromEntries(known), {
    source,
    timeZone: site.definition.timeZone,
  });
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
