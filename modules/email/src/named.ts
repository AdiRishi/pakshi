import { fillIn, readerOf, type Reader } from "@repo/definition/texts";
import type { EmailRow, SiteEmailMessage } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { email } from "./contract/index.ts";
import { writeEmail } from "./writing/write.ts";

type Named = InputOf<typeof email, "send_named">;

function content(
  message: SiteEmailMessage,
  first: string,
  reader: Reader,
  values: Named["values"],
) {
  const { facts, ...texts } = message.defaults[reader.tag] ?? message.defaults[first]!;
  const rows = Object.entries(facts).map(([name, label]): EmailRow => [
    label,
    fillIn(`{${name}}`, values, reader),
  ]);
  return { texts, parts: rows.length ? [{ facts: rows }] : [] };
}

const invalid = (field: string, message: string) =>
  new Refusal({ code: "invalid", fields: [field], message });

export const namedLetter = Effect.fnUntraced(function* ({
  message: name,
  values,
  language,
}: Named) {
  const { definition } = (yield* Call).release;
  const messages = definition.email?.messages;
  const message = messages?.[name];
  if (!messages || !Object.hasOwn(messages, name) || !message)
    return yield* invalid("message", "Choose a message declared in email.messages.");
  if (!definition.languages.includes(language))
    return yield* invalid("language", "Choose a language of this site.");
  const { example } = message;
  for (const [key, sample] of Object.entries(example)) {
    const value = values[key];
    if (typeof value !== typeof sample || (typeof value === "string" && !value.trim()))
      return yield* invalid(`values.${key}`, `Provide a ${typeof sample} for ${key}.`);
  }
  if (Object.keys(values).length !== Object.keys(example).length)
    return yield* invalid("values", "Only include values declared in the message example.");
  const reader = readerOf(language, definition);
  const { texts, parts } = content(message, definition.languages[0], reader, values);
  return writeEmail({ texts: {} }, { values, parts }, reader, texts);
});
